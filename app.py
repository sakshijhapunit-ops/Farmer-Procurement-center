import os
import uuid
from datetime import datetime
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.exceptions import HTTPException
from database import get_connection, get_db_backend, init_db, seed_mock_data

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

app = Flask(__name__)
CORS(app)

# Crop rates (INR / Quintal), moisture limits (%), and max foreign matter (%)
CROP_RULES = {
    "Paddy": {"rate": 3100, "maxMoisture": 17.0, "maxForeign": 2.0},
    "Wheat": {"rate": 2425, "maxMoisture": 12.0, "maxForeign": 2.0},
    "Maize": {"rate": 2225, "maxMoisture": 14.0, "maxForeign": 2.0},
    "Soybean": {"rate": 4892, "maxMoisture": 12.0, "maxForeign": 2.0},
}

QUOTA_PER_ACRE = 21.0


def generate_code(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


def error_response(message, status=400):
    return jsonify({"success": False, "message": message}), status


# Initialize database & seed mock farmers on startup
init_db()


# --------------------------------
# FRONTEND & HEALTH ROUTES
# --------------------------------

@app.route("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/style.css")
def serve_css():
    return send_from_directory(BASE_DIR, "style.css")


@app.route("/script.js")
def serve_js():
    return send_from_directory(BASE_DIR, "script.js")


@app.route("/api/health")
def health():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        cursor.execute("SELECT COUNT(*) AS cnt FROM farmers")
        farmers = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM tokens")
        tokens = cursor.fetchone()["cnt"]
        return jsonify({
            "success": True,
            "database": "Connected",
            "backend": get_db_backend(),
            "counts": {"farmers": farmers, "tokens": tokens},
        })
    finally:
        cursor.close()
        connection.close()


@app.route("/api/crops", methods=["GET"])
def get_crops():
    return jsonify(CROP_RULES)


@app.route("/api/demo/reset", methods=["POST"])
def reset_demo():
    result = seed_mock_data(reset=True)
    return jsonify({
        "success": True,
        "message": f"Mock database restored with {result['farmers']} farmers.",
        "backend": get_db_backend(),
        **result,
    })


# --------------------------------
# 1. FARMER MANAGEMENT
# --------------------------------

@app.route("/api/farmers", methods=["GET"])
def get_farmers():
    query_text = (request.args.get("q") or "").strip()
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        sql = """
            SELECT
                f.*,
                COALESCE(SUM(CASE WHEN t.status != 'Cancelled' THEN t.expected_qty ELSE 0 END), 0) AS used_quota,
                COUNT(CASE WHEN t.status != 'Cancelled' THEN 1 END) AS token_count
            FROM farmers f
            LEFT JOIN tokens t ON t.farmer_id = f.id
        """
        params = []
        if query_text:
            like = f"%{query_text}%"
            sql += " WHERE f.name LIKE %s OR f.village LIKE %s OR f.farmer_code LIKE %s "
            params.extend([like, like, like])

        sql += " GROUP BY f.id ORDER BY f.id DESC "
        cursor.execute(sql, params or None)
        farmers = cursor.fetchall()

        for farmer in farmers:
            acres = float(farmer["acres"])
            max_quota = round(acres * QUOTA_PER_ACRE, 2)
            used_quota = round(float(farmer["used_quota"] or 0), 2)
            farmer["acres"] = acres
            farmer["used_quota"] = used_quota
            farmer["max_quota"] = max_quota
            farmer["remaining_quota"] = round(max(0.0, max_quota - used_quota), 2)

        return jsonify(farmers)
    finally:
        cursor.close()
        connection.close()


@app.route("/api/farmers", methods=["POST"])
def add_farmer():
    data = request.get_json(silent=True) or {}

    required = ["name", "village", "acres"]
    for field in required:
        if field not in data or data[field] in (None, ""):
            return error_response(f"{field} is required")

    try:
        acres = float(data["acres"])
        if acres <= 0:
            return error_response("Acres must be greater than zero")
    except (ValueError, TypeError):
        return error_response("Invalid land area")

    aadhaar = (data.get("aadhaar") or "").strip()
    phone = (data.get("phone") or "").strip()
    bank = (data.get("bank") or "").strip()
    farmer_code = generate_code("FRM")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        if aadhaar:
            cursor.execute(
                "SELECT farmer_code FROM farmers WHERE aadhaar_ref = %s",
                (aadhaar,),
            )
            existing = cursor.fetchone()
            if existing:
                return error_response(
                    f"AgriStack/Aadhaar ID already registered ({existing['farmer_code']})",
                    409,
                )

        cursor.execute(
            """
            INSERT INTO farmers
            (farmer_code, name, aadhaar_ref, phone, village, acres, bank_ref)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                farmer_code,
                data["name"].strip(),
                aadhaar,
                phone,
                data["village"].strip(),
                acres,
                bank,
            ),
        )
        connection.commit()
        farmer_id = cursor.lastrowid

        return jsonify({
            "success": True,
            "message": "Farmer registered successfully",
            "farmer_id": farmer_id,
            "farmer_code": farmer_code,
        }), 201
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 2. PROCUREMENT CENTERS
# --------------------------------

@app.route("/api/centers", methods=["GET"])
def get_centers():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT * FROM centers
            WHERE available = TRUE
            ORDER BY center_name
        """)
        centers = cursor.fetchall()
        return jsonify(centers)
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 3. TOKEN BOOKING
# --------------------------------

@app.route("/api/tokens", methods=["GET"])
def get_tokens():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                t.id,
                t.token_code,
                t.crop,
                t.expected_qty,
                t.procurement_date,
                t.slot,
                t.status,
                f.id AS farmer_id,
                f.farmer_code,
                f.name AS farmer_name,
                f.village AS farmer_village,
                c.id AS center_id,
                c.center_name
            FROM tokens t
            JOIN farmers f ON t.farmer_id = f.id
            LEFT JOIN centers c ON t.center_id = c.id
            ORDER BY t.id DESC
        """)
        tokens = cursor.fetchall()
        for token in tokens:
            token["procurement_date"] = str(token["procurement_date"])
            token["expected_qty"] = float(token["expected_qty"])
        return jsonify(tokens)
    finally:
        cursor.close()
        connection.close()


@app.route("/api/tokens", methods=["POST"])
def book_token():
    data = request.get_json(silent=True) or {}

    required = ["farmer_id", "crop", "expected_qty", "date", "slot"]
    for field in required:
        if field not in data or data[field] in (None, ""):
            return error_response(f"{field} is required")

    crop = data["crop"]
    if crop not in CROP_RULES:
        return error_response("Invalid crop")

    try:
        expected_qty = float(data["expected_qty"])
        if expected_qty <= 0:
            return error_response("Quantity must be greater than zero")

        procurement_date = datetime.strptime(data["date"], "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return error_response("Invalid quantity or date")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("SELECT * FROM farmers WHERE id = %s", (data["farmer_id"],))
        farmer = cursor.fetchone()
        if not farmer:
            return error_response("Farmer not found", 404)

        cursor.execute(
            """
            SELECT COALESCE(SUM(expected_qty), 0) AS used_qty
            FROM tokens
            WHERE farmer_id = %s AND status != 'Cancelled'
            """,
            (farmer["id"],),
        )
        used_qty = float(cursor.fetchone()["used_qty"] or 0)
        max_quota = float(farmer["acres"]) * QUOTA_PER_ACRE
        remaining_quota = max(0.0, max_quota - used_qty)

        if expected_qty > remaining_quota + 1e-6:
            return error_response(
                f"Land quota exceeded. Remaining quota for {farmer['name']}: "
                f"{remaining_quota:.1f} Qtl (of {max_quota:.1f} Qtl)"
            )

        center_id = data.get("center_id")
        if center_id:
            cursor.execute(
                "SELECT id FROM centers WHERE id = %s AND available = TRUE",
                (center_id,),
            )
            if not cursor.fetchone():
                return error_response("Procurement center not found", 404)

        token_code = generate_code("TKN")
        cursor.execute(
            """
            INSERT INTO tokens
            (token_code, farmer_id, center_id, crop,
             expected_qty, procurement_date, slot, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'Pending')
            """,
            (
                token_code,
                farmer["id"],
                center_id,
                crop,
                expected_qty,
                str(procurement_date),
                data["slot"],
            ),
        )
        connection.commit()

        return jsonify({
            "success": True,
            "message": "Token booked successfully",
            "token_code": token_code,
        }), 201
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 4. SCHEDULE AND STATUS UPDATES
# --------------------------------

@app.route("/api/tokens/<token_code>/status", methods=["PATCH"])
def update_token_status(token_code):
    data = request.get_json(silent=True) or {}
    new_status = data.get("status")

    allowed_statuses = [
        "Pending",
        "Scheduled",
        "In Progress",
        "Completed",
        "Cancelled",
    ]
    if new_status not in allowed_statuses:
        return error_response("Invalid procurement status")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("SELECT id, status FROM tokens WHERE token_code = %s", (token_code,))
        token = cursor.fetchone()
        if not token:
            return error_response("Token not found", 404)

        if token["status"] == "Completed" and new_status != "Completed":
            return error_response("Completed token with weighment cannot be modified")

        cursor.execute(
            "UPDATE tokens SET status = %s WHERE token_code = %s",
            (new_status, token_code),
        )
        connection.commit()

        return jsonify({
            "success": True,
            "message": f"Token {token_code} updated to {new_status}",
        })
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 5. WEIGHMENT AND QUALITY CHECK
# --------------------------------

@app.route("/api/weighments", methods=["POST"])
def add_weighment():
    data = request.get_json(silent=True) or {}

    required = ["token_code", "moisture", "gross_weight", "tare_weight"]
    for field in required:
        if field not in data or data[field] in (None, ""):
            return error_response(f"{field} is required")

    try:
        moisture = float(data["moisture"])
        foreign_matter = float(data.get("foreign_matter", 0.0) or 0.0)
        gross = float(data["gross_weight"])
        tare = float(data["tare_weight"])

        if moisture < 0 or foreign_matter < 0 or foreign_matter > 10 or gross <= 0 or tare < 0:
            return error_response("Invalid weight, moisture, or foreign matter value")

        if gross <= tare:
            return error_response("Gross weight must be greater than tare weight")
    except (ValueError, TypeError):
        return error_response("Invalid numeric values")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT * FROM tokens
            WHERE token_code = %s AND status NOT IN ('Completed', 'Cancelled')
            FOR UPDATE
            """,
            (data["token_code"],),
        )
        token = cursor.fetchone()
        if not token:
            return error_response("Active pending token not found", 404)

        rule = CROP_RULES[token["crop"]]
        if moisture > rule["maxMoisture"]:
            return error_response(
                f"Quality rejected. Maximum moisture for "
                f"{token['crop']} is {rule['maxMoisture']}%"
            )

        if foreign_matter > rule["maxForeign"]:
            return error_response(
                f"Quality rejected. Maximum foreign matter for "
                f"{token['crop']} is {rule['maxForeign']}%"
            )

        net_weight = round(gross - tare, 2)
        amount = round(net_weight * rule["rate"], 2)
        receipt_code = generate_code("RCP")

        cursor.execute(
            """
            INSERT INTO weighments
            (receipt_code, token_id, moisture, foreign_matter, gross_weight,
             tare_weight, net_weight, rate, amount)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                receipt_code,
                token["id"],
                moisture,
                foreign_matter,
                gross,
                tare,
                net_weight,
                rule["rate"],
                amount,
            ),
        )

        cursor.execute(
            """
            INSERT INTO payments (receipt_code, amount, status)
            VALUES (%s, %s, 'Pending')
            """,
            (receipt_code, amount),
        )

        cursor.execute(
            "UPDATE tokens SET status = 'Completed' WHERE id = %s",
            (token["id"],),
        )

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Weighment approved",
            "receipt_code": receipt_code,
            "crop": token["crop"],
            "net_weight": net_weight,
            "rate": rule["rate"],
            "amount": amount,
            "payment_status": "Pending",
        }), 201
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 6. VIEW WEIGHMENTS
# --------------------------------

@app.route("/api/weighments", methods=["GET"])
def get_weighments():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                w.receipt_code,
                w.moisture,
                COALESCE(w.foreign_matter, 0) AS foreign_matter,
                w.gross_weight,
                w.tare_weight,
                w.net_weight,
                w.rate,
                w.amount,
                w.created_at,
                t.token_code,
                t.crop,
                f.farmer_code,
                f.name AS farmer_name,
                f.village AS farmer_village,
                c.center_name
            FROM weighments w
            JOIN tokens t ON w.token_id = t.id
            JOIN farmers f ON t.farmer_id = f.id
            LEFT JOIN centers c ON t.center_id = c.id
            ORDER BY w.id DESC
        """)
        records = cursor.fetchall()
        for r in records:
            r["moisture"] = float(r["moisture"])
            r["foreign_matter"] = float(r["foreign_matter"] or 0)
            r["gross_weight"] = float(r["gross_weight"])
            r["tare_weight"] = float(r["tare_weight"])
            r["net_weight"] = float(r["net_weight"])
            r["rate"] = float(r["rate"])
            r["amount"] = float(r["amount"])
            if r.get("created_at"):
                r["created_at"] = str(r["created_at"])
        return jsonify(records)
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 7. PAYMENT MANAGEMENT
# --------------------------------

@app.route("/api/payments", methods=["GET"])
def get_payments():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                p.receipt_code,
                p.amount,
                p.status,
                p.payment_reference,
                p.paid_at,
                f.farmer_code,
                f.name AS farmer_name,
                f.bank_ref,
                t.crop,
                w.net_weight
            FROM payments p
            JOIN weighments w ON p.receipt_code = w.receipt_code
            JOIN tokens t ON w.token_id = t.id
            JOIN farmers f ON t.farmer_id = f.id
            ORDER BY p.id DESC
        """)
        payments = cursor.fetchall()
        for payment in payments:
            payment["amount"] = float(payment["amount"])
            payment["net_weight"] = float(payment["net_weight"])
            if payment["paid_at"]:
                paid_val = payment["paid_at"]
                payment["paid_at"] = (
                    paid_val.isoformat() if hasattr(paid_val, "isoformat") else str(paid_val)
                )
        return jsonify(payments)
    finally:
        cursor.close()
        connection.close()


@app.route("/api/payments/<receipt_code>/settle", methods=["POST"])
def settle_payment(receipt_code):
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT * FROM payments
            WHERE receipt_code = %s
            FOR UPDATE
            """,
            (receipt_code,),
        )
        payment = cursor.fetchone()

        if not payment:
            return error_response("Payment record not found", 404)

        if payment["status"] == "Settled":
            return error_response("Payment already settled")

        payment_reference = generate_code("DEMO")

        cursor.execute(
            """
            UPDATE payments
            SET status = 'Settled',
                payment_reference = %s,
                paid_at = NOW()
            WHERE receipt_code = %s
            """,
            (payment_reference, receipt_code),
        )
        connection.commit()

        return jsonify({
            "success": True,
            "message": "Demo payment marked as settled",
            "reference": payment_reference,
            "amount": float(payment["amount"]),
        })
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# 8. DASHBOARD STATISTICS
# --------------------------------

@app.route("/api/dashboard", methods=["GET"])
def dashboard():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("SELECT COUNT(*) AS total_farmers FROM farmers")
        farmers = cursor.fetchone()["total_farmers"]

        cursor.execute("""
            SELECT COUNT(*) AS active_tokens
            FROM tokens
            WHERE status IN ('Pending', 'Scheduled', 'In Progress')
        """)
        active_tokens = cursor.fetchone()["active_tokens"]

        cursor.execute("""
            SELECT COUNT(*) AS completed_tokens
            FROM tokens
            WHERE status = 'Completed'
        """)
        completed_tokens = cursor.fetchone()["completed_tokens"]

        cursor.execute("""
            SELECT COALESCE(SUM(net_weight), 0) AS total_quantity
            FROM weighments
        """)
        quantity = float(cursor.fetchone()["total_quantity"])

        cursor.execute("""
            SELECT COALESCE(SUM(amount), 0) AS total_paid
            FROM payments
            WHERE status = 'Settled'
        """)
        payout = float(cursor.fetchone()["total_paid"])

        cursor.execute("""
            SELECT COALESCE(SUM(amount), 0) AS pending_payout
            FROM payments
            WHERE status = 'Pending'
        """)
        pending_payout = float(cursor.fetchone()["pending_payout"])

        cursor.execute("""
            SELECT
                t.crop,
                COUNT(w.id) AS lots,
                COALESCE(SUM(w.net_weight), 0) AS quantity,
                COALESCE(SUM(w.amount), 0) AS amount
            FROM weighments w
            JOIN tokens t ON w.token_id = t.id
            GROUP BY t.crop
            ORDER BY amount DESC
        """)
        crop_breakdown = [
            {
                "crop": row["crop"],
                "lots": row["lots"],
                "quantity": float(row["quantity"]),
                "amount": float(row["amount"]),
            }
            for row in cursor.fetchall()
        ]

        return jsonify({
            "total_farmers": farmers,
            "active_tokens": active_tokens,
            "completed_tokens": completed_tokens,
            "total_quantity": quantity,
            "total_paid": payout,
            "pending_payout": pending_payout,
            "crop_breakdown": crop_breakdown,
            "db_backend": get_db_backend(),
        })
    finally:
        cursor.close()
        connection.close()


# --------------------------------
# ERROR HANDLERS FOR API ROUTES
# --------------------------------

@app.errorhandler(HTTPException)
def handle_http_error(error):
    if request.path.startswith("/api/"):
        return error_response(error.description or "Request failed", error.code or 400)
    return error


@app.errorhandler(Exception)
def handle_unexpected_error(error):
    if request.path.startswith("/api/"):
        return error_response(f"Server error: {error}", 500)
    raise error


# --------------------------------
# START SERVER
# --------------------------------

if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=True,
    )
