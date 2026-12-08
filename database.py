"""Database layer with MySQL support and automatic SQLite mock-DB fallback."""

import os
import re
import sqlite3
import mysql.connector
from dotenv import load_dotenv
from mock_data import MOCK_CENTERS, MOCK_FARMERS, MOCK_WEIGHMENTS, get_mock_tokens

load_dotenv()

SQLITE_DB_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    os.getenv("SQLITE_DB_FILE", "farmer_procurement.db"),
)

_ACTIVE_BACKEND = None


def _translate_sql_for_sqlite(query: str) -> str:
    """Adapt MySQL-flavored queries in app.py to SQLite syntax."""
    adapted = query.replace("%s", "?")
    adapted = re.sub(r"\bNOW\(\)", "CURRENT_TIMESTAMP", adapted, flags=re.IGNORECASE)
    adapted = re.sub(r"\bFOR\s+UPDATE\b", "", adapted, flags=re.IGNORECASE)
    adapted = re.sub(r"\bavailable\s*=\s*TRUE\b", "available = 1", adapted, flags=re.IGNORECASE)
    adapted = re.sub(r"\bavailable\s*=\s*FALSE\b", "available = 0", adapted, flags=re.IGNORECASE)
    return adapted


class SQLiteCursorWrapper:
    """Cursor wrapper providing MySQLdb-compatible dictionary=True and %s placeholders."""

    def __init__(self, raw_conn: sqlite3.Connection, dictionary: bool = False):
        self._conn = raw_conn
        self._dictionary = dictionary
        self._cursor = raw_conn.cursor()

    @property
    def lastrowid(self):
        return self._cursor.lastrowid

    @property
    def rowcount(self):
        return self._cursor.rowcount

    def execute(self, query: str, params=None):
        sql = _translate_sql_for_sqlite(query)
        if params is None:
            self._cursor.execute(sql)
        else:
            self._cursor.execute(sql, tuple(params))
        return self

    def fetchone(self):
        row = self._cursor.fetchone()
        if row is None:
            return None
        return dict(row) if self._dictionary else tuple(row)

    def fetchall(self):
        rows = self._cursor.fetchall()
        if self._dictionary:
            return [dict(r) for r in rows]
        return [tuple(r) for r in rows]

    def close(self):
        self._cursor.close()


class SQLiteConnectionWrapper:
    """Connection wrapper matching mysql.connector connection API."""

    backend = "sqlite"

    def __init__(self, db_path: str):
        self._conn = sqlite3.connect(db_path, timeout=10)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON;")

    def cursor(self, dictionary: bool = False):
        return SQLiteCursorWrapper(self._conn, dictionary=dictionary)

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        self._conn.close()


def _connect_mysql(timeout: int = 2):
    return mysql.connector.connect(
        host=os.getenv("DB_HOST", "localhost"),
        user=os.getenv("DB_USER", "root"),
        password=os.getenv("DB_PASSWORD", ""),
        database=os.getenv("DB_NAME", "farmer_procurement"),
        port=int(os.getenv("DB_PORT", "3306")),
        connection_timeout=timeout,
    )


def resolve_backend() -> str:
    """Determine active database backend once (mysql or sqlite)."""
    global _ACTIVE_BACKEND
    if _ACTIVE_BACKEND is not None:
        return _ACTIVE_BACKEND

    configured = os.getenv("DB_BACKEND", "auto").strip().lower()
    if configured == "sqlite":
        _ACTIVE_BACKEND = "sqlite"
        return _ACTIVE_BACKEND

    try:
        conn = _connect_mysql(timeout=1)
        conn.close()
        _ACTIVE_BACKEND = "mysql"
    except mysql.connector.Error as err:
        if configured == "mysql":
            raise
        print(f"MySQL unavailable ({err}); using local SQLite mock database.")
        _ACTIVE_BACKEND = "sqlite"

    return _ACTIVE_BACKEND


def get_db_backend() -> str:
    return resolve_backend()


def get_connection():
    backend = resolve_backend()
    if backend == "mysql":
        return _connect_mysql(timeout=5)
    return SQLiteConnectionWrapper(SQLITE_DB_PATH)


def _create_sqlite_schema(conn: SQLiteConnectionWrapper):
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS farmers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            farmer_code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            aadhaar_ref TEXT,
            phone TEXT,
            village TEXT,
            acres REAL NOT NULL,
            bank_ref TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS centers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            center_name TEXT NOT NULL UNIQUE,
            location TEXT NOT NULL,
            available INTEGER DEFAULT 1
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            token_code TEXT UNIQUE NOT NULL,
            farmer_id INTEGER NOT NULL,
            center_id INTEGER,
            crop TEXT NOT NULL,
            expected_qty REAL NOT NULL,
            procurement_date TEXT NOT NULL,
            slot TEXT NOT NULL,
            status TEXT DEFAULT 'Pending',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (farmer_id) REFERENCES farmers(id),
            FOREIGN KEY (center_id) REFERENCES centers(id)
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS weighments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            receipt_code TEXT UNIQUE NOT NULL,
            token_id INTEGER NOT NULL UNIQUE,
            moisture REAL NOT NULL,
            foreign_matter REAL DEFAULT 0.0,
            gross_weight REAL NOT NULL,
            tare_weight REAL NOT NULL,
            net_weight REAL NOT NULL,
            rate REAL NOT NULL,
            amount REAL NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (token_id) REFERENCES tokens(id)
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            receipt_code TEXT UNIQUE NOT NULL,
            amount REAL NOT NULL,
            status TEXT DEFAULT 'Pending',
            payment_reference TEXT,
            paid_at TIMESTAMP NULL,
            FOREIGN KEY (receipt_code) REFERENCES weighments(receipt_code)
        )
    """)
    conn.commit()
    cur.close()


def _ensure_mysql_columns(conn):
    """Best-effort column checks when running against an existing MySQL schema."""
    cur = conn.cursor()
    for stmt in (
        "ALTER TABLE farmers ADD COLUMN phone VARCHAR(20)",
        "ALTER TABLE weighments ADD COLUMN foreign_matter DECIMAL(5,2) DEFAULT 0.00",
    ):
        try:
            cur.execute(stmt)
            conn.commit()
        except mysql.connector.Error:
            pass
    cur.close()


def seed_mock_data(reset: bool = False):
    """Populate procurement centers, mock farmers, tokens, weighments, and payments."""
    conn = get_connection()
    cur = conn.cursor(dictionary=True)

    try:
        if reset:
            cur.execute("DELETE FROM payments")
            cur.execute("DELETE FROM weighments")
            cur.execute("DELETE FROM tokens")
            cur.execute("DELETE FROM farmers")
            cur.execute("DELETE FROM centers")
            conn.commit()

        # 1. Seed procurement centers
        for center in MOCK_CENTERS:
            cur.execute(
                "SELECT id FROM centers WHERE center_name = %s",
                (center["center_name"],),
            )
            if not cur.fetchone():
                cur.execute(
                    "INSERT INTO centers (center_name, location, available) VALUES (%s, %s, %s)",
                    (center["center_name"], center["location"], 1 if center["available"] else 0),
                )

        # 2. Check if farmers already exist
        cur.execute("SELECT COUNT(*) AS cnt FROM farmers")
        farmer_count = cur.fetchone()["cnt"]
        if farmer_count > 0 and not reset:
            conn.commit()
            return {"seeded": False, "farmers": farmer_count}

        # 3. Insert mock farmers
        farmer_id_by_code = {}
        for farmer in MOCK_FARMERS:
            cur.execute(
                """
                INSERT INTO farmers
                (farmer_code, name, aadhaar_ref, phone, village, acres, bank_ref)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    farmer["farmer_code"],
                    farmer["name"],
                    farmer["aadhaar_ref"],
                    farmer["phone"],
                    farmer["village"],
                    farmer["acres"],
                    farmer["bank_ref"],
                ),
            )
            farmer_id_by_code[farmer["farmer_code"]] = cur.lastrowid

        # Map center_name -> center_id
        cur.execute("SELECT id, center_name FROM centers")
        center_id_by_name = {row["center_name"]: row["id"] for row in cur.fetchall()}

        # 4. Insert mock tokens
        token_id_by_code = {}
        for token in get_mock_tokens():
            cur.execute(
                """
                INSERT INTO tokens
                (token_code, farmer_id, center_id, crop, expected_qty, procurement_date, slot, status)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    token["token_code"],
                    farmer_id_by_code[token["farmer_code"]],
                    center_id_by_name.get(token["center_name"]),
                    token["crop"],
                    token["expected_qty"],
                    token["procurement_date"],
                    token["slot"],
                    token["status"],
                ),
            )
            token_id_by_code[token["token_code"]] = cur.lastrowid

        # 5. Insert mock weighments & payments
        for w in MOCK_WEIGHMENTS:
            cur.execute(
                """
                INSERT INTO weighments
                (receipt_code, token_id, moisture, foreign_matter, gross_weight, tare_weight, net_weight, rate, amount)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    w["receipt_code"],
                    token_id_by_code[w["token_code"]],
                    w["moisture"],
                    w["foreign_matter"],
                    w["gross_weight"],
                    w["tare_weight"],
                    w["net_weight"],
                    w["rate"],
                    w["amount"],
                ),
            )

            if w["payment_status"] == "Settled":
                cur.execute(
                    """
                    INSERT INTO payments (receipt_code, amount, status, payment_reference, paid_at)
                    VALUES (%s, %s, 'Settled', %s, NOW())
                    """,
                    (w["receipt_code"], w["amount"], w["payment_reference"]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO payments (receipt_code, amount, status)
                    VALUES (%s, %s, 'Pending')
                    """,
                    (w["receipt_code"], w["amount"]),
                )

        conn.commit()
        return {"seeded": True, "farmers": len(MOCK_FARMERS)}
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def init_db():
    """Initialize schema and ensure mock database is seeded on first run."""
    backend = resolve_backend()
    conn = get_connection()
    try:
        if backend == "sqlite":
            _create_sqlite_schema(conn)
        else:
            _ensure_mysql_columns(conn)
    finally:
        conn.close()

    seed_mock_data(reset=False)
