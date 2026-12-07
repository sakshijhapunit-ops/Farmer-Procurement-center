
from flask import Flask, request, jsonify
from flask_cors import CORS
from database import get_connection
from datetime import datetime
import uuid

app = Flask(__name__)
CORS(app)

# Crop rates and moisture limits
CROP_RULES = {
    "Paddy": {"rate": 3100, "maxMoisture": 17.0},
    "Wheat": {"rate": 2425, "maxMoisture": 12.0},
    "Maize": {"rate": 2225, "maxMoisture": 14.0},
    "Soybean": {"rate": 4892, "maxMoisture": 12.0}
}


def generate_code(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


def error_response(message, status=400):
    return jsonify({"success": False, "message": message}), status


@app.route("/")
def home():
    return jsonify({
        "success": True,
        "message": "Smart Farmer Procurement Backend is running!"
    })


@app.route("/api/health")
def health():
    connection = get_connection()
    connection.close()

    return jsonify({
        "success": True,
        "database": "Connected"
    })


# --------------------------------
# 1. FARMER MANAGEMENT
# --------------------------------

@app.route("/api/farmers", methods=["GET"])
def get_farmers():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    cursor.execute("SELECT * FROM farmers ORDER BY id DESC")
    farmers = cursor.fetchall()

    cursor.close()
    connection.close()

    return jsonify(farmers)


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

    farmer_code = generate_code("FRM")

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        INSERT INTO farmers
        (farmer_code, name, aadhaar_ref, village, acres, bank_ref)
        VALUES (%s, %s, %s, %s, %s, %s)
    """, (
        farmer_code,
        data["name"].strip(),
        data.get("aadhaar", ""),
        data["village"].strip(),
        acres,
        data.get("bank", "")
    ))

    connection.commit()
    farmer_id = cursor.lastrowid

    cursor.close()
    connection.close()

    return jsonify({
        "success": True,
        "message": "Farmer registered successfully",
        "farmer_id": farmer_id,
        "farmer_code": farmer_code
    }), 201


# --------------------------------
# 2. PROCUREMENT CENTERS
# --------------------------------

@app.route("/api/centers", methods=["GET"])
def get_centers():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    cursor.execute("""
        SELECT * FROM centers
        WHERE available = TRUE
        ORDER BY center_name
    """)

    centers = cursor.fetchall()

    cursor.close()
    connection.close()

    return jsonify(centers)


# --------------------------------
# 3. TOKEN BOOKING
# --------------------------------

@app.route("/api/tokens", methods=["GET"])
def get_tokens():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    cursor.execute("""
        SELECT
            t.token_code,
            t.crop,
            t.expected_qty,
            t.procurement_date,
            t.slot,
            t.status,
            f.farmer_code,
            f.name AS farmer_name,
            c.center_name
        FROM tokens t
        JOIN farmers f ON t.farmer_id = f.id
        LEFT JOIN centers c ON t.center_id = c.id
        ORDER BY t.id DESC
    """)

    tokens = cursor.fetchall()

    for token in tokens:
        token["procurement_date"] = str(token["procurement_date"])

    cursor.close()
    connection.close()

    return jsonify(tokens)


@app.route("/api/tokens", methods=["POST"])
def book_token():
    data = request.get_json(silent=True) or {}

    required = [
        "farmer_id",
        "crop",
        "expected_qty",
        "date",
        "slot"
    ]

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

        procurement_date = datetime.strptime(
            data["date"], "%Y-%m-%d"
        ).date()
    except (ValueError, TypeError):
        return error_response("Invalid quantity or date")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            "SELECT * FROM farmers WHERE id = %s",
            (data["farmer_id"],)
        )
        farmer = cursor.fetchone()

        if not farmer:
            return error_response("Farmer not found", 404)

        max_quota = float(farmer["acres"]) * 21

        if expected_qty > max_quota:
            return error_response(
                f"Land quota exceeded. Maximum allowed: {max_quota:.1f} Qtl"
            )

        center_id = data.get("center_id")

        if center_id:
            cursor.execute(
                "SELECT id FROM centers WHERE id = %s AND available = TRUE",
                (center_id,)
            )
            if not cursor.fetchone():
                return error_response("Procurement center not found", 404)

        token_code = generate_code("TKN")

        cursor.execute("""
            INSERT INTO tokens
            (token_code, farmer_id, center_id, crop,
             expected_qty, procurement_date, slot, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'Pending')
        """, (
            token_code,
            farmer["id"],
            center_id,
            crop,
            expected_qty,
            procurement_date,
            data["slot"]
        ))

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Token booked successfully",
            "token_code": token_code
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
        "Cancelled"
    ]

    if new_status not in allowed_statuses:
        return error_response("Invalid procurement status")

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        UPDATE tokens
        SET status = %s
        WHERE token_code = %s
    """, (new_status, token_code))

    connection.commit()
    updated = cursor.rowcount

    cursor.close()
    connection.close()

    if not updated:
        return error_response("Token not found", 404)

    return jsonify({
        "success": True,
        "message": "Procurement schedule/status updated"
    })


# --------------------------------
# 5. WEIGHMENT AND QUALITY CHECK
# --------------------------------

@app.route("/api/weighments", methods=["POST"])
def add_weighment():
    data = request.get_json(silent=True) or {}

    required = [
        "token_code",
        "moisture",
        "gross_weight",
        "tare_weight"
    ]

    for field in required:
        if field not in data or data[field] in (None, ""):
            return error_response(f"{field} is required")

    try:
        moisture = float(data["moisture"])
        gross = float(data["gross_weight"])
        tare = float(data["tare_weight"])

        if moisture < 0 or gross <= 0 or tare < 0:
            return error_response("Invalid weight or moisture value")

        if gross <= tare:
            return error_response(
                "Gross weight must be greater than tare weight"
            )

    except (ValueError, TypeError):
        return error_response("Invalid numeric values")

    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT * FROM tokens
            WHERE token_code = %s AND status != 'Completed'
            FOR UPDATE
        """, (data["token_code"],))

        token = cursor.fetchone()

        if not token:
            return error_response("Pending token not found", 404)

        rule = CROP_RULES[token["crop"]]

        if moisture > rule["maxMoisture"]:
            return error_response(
                f"Quality rejected. Maximum moisture for "
                f"{token['crop']} is {rule['maxMoisture']}%"
            )

        net_weight = round(gross - tare, 2)
        amount = round(net_weight * rule["rate"], 2)
        receipt_code = generate_code("RCP")

        cursor.execute("""
            INSERT INTO weighments
            (receipt_code, token_id, moisture, gross_weight,
             tare_weight, net_weight, rate, amount)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """, (
            receipt_code,
            token["id"],
            moisture,
            gross,
            tare,
            net_weight,
            rule["rate"],
            amount
        ))

        cursor.execute("""
            INSERT INTO payments (receipt_code, amount, status)
            VALUES (%s, %s, 'Pending')
        """, (receipt_code, amount))

        cursor.execute("""
            UPDATE tokens
            SET status = 'Completed'
            WHERE id = %s
        """, (token["id"],))

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Weighment approved",
            "receipt_code": receipt_code,
            "crop": token["crop"],
            "net_weight": net_weight,
            "rate": rule["rate"],
            "amount": amount,
            "payment_status": "Pending"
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

    cursor.execute("""
        SELECT
            w.receipt_code,
            w.moisture,
            w.net_weight,
            w.rate,
            w.amount,
            t.token_code,
            t.crop,
            f.name AS farmer_name
        FROM weighments w
        JOIN tokens t ON w.token_id = t.id
        JOIN farmers f ON t.farmer_id = f.id
        ORDER BY w.id DESC
    """)

    records = cursor.fetchall()

    cursor.close()
    connection.close()

    return jsonify(records)


# --------------------------------
# 7. PAYMENT MANAGEMENT
# --------------------------------

@app.route("/api/payments", methods=["GET"])
def get_payments():
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    cursor.execute("""
        SELECT
            p.receipt_code,
            p.amount,
            p.status,
            p.payment_reference,
            p.paid_at,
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
        if payment["paid_at"]:
            payment["paid_at"] = payment["paid_at"].isoformat()

    cursor.close()
    connection.close()

    return jsonify(payments)


@app.route("/api/payments/<receipt_code>/settle", methods=["POST"])
def settle_payment(receipt_code):
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT * FROM payments
            WHERE receipt_code = %s
            FOR UPDATE
        """, (receipt_code,))

        payment = cursor.fetchone()

        if not payment:
            return error_response("Payment record not found", 404)

        if payment["status"] == "Settled":
            return error_response("Payment already settled")

        payment_reference = generate_code("DEMO")

        cursor.execute("""
            UPDATE payments
            SET status = 'Settled',
                payment_reference = %s,
                paid_at = NOW()
            WHERE receipt_code = %s
        """, (payment_reference, receipt_code))

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Demo payment marked as settled",
            "reference": payment_reference,
            "amount": float(payment["amount"])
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

    cursor.execute("""
        SELECT COUNT(*) AS total_farmers
        FROM farmers
    """)
    farmers = cursor.fetchone()["total_farmers"]

    cursor.execute("""
        SELECT COUNT(*) AS active_tokens
        FROM tokens
        WHERE status IN ('Pending', 'Scheduled', 'In Progress')
    """)
    tokens = cursor.fetchone()["active_tokens"]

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

    cursor.close()
    connection.close()

    return jsonify({
        "total_farmers": farmers,
        "active_tokens": tokens,
        "total_quantity": quantity,
        "total_paid": payout
    })


# --------------------------------
# START SERVER
# --------------------------------

if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=True
    )
