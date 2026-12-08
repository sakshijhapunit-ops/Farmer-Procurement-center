# AgriProcure - Farmer Procurement Center

AgriProcure is a small web application for managing agricultural procurement at mandi and procurement centers. It provides a browser-based dashboard backed by a Flask API and a relational database.

## Features

- Farmer registration and searchable farmer directory
- Digital procurement token booking with crop, center, date, and time slot
- Land-based quota tracking (21 quintals per acre)
- Token status updates
- Crop quality checks and weighment recording
- Weighment slips and a payment ledger
- Dashboard summaries for farmers, tokens, procured quantity, and payouts
- Demo data for farmers, procurement centers, tokens, weighments, and payments

The configured crop rates and quality limits are maintained in `app.py`. Payment settlement is simulated: it marks a payment as settled and creates a demo reference; it does not initiate a real bank transfer.

## Requirements

- Python 3
- pip
- A modern web browser
- MySQL Server only if you want to use MySQL; SQLite is available for local/demo use

Python dependencies are listed in `requirements.txt`:

- Flask
- Flask-CORS
- mysql-connector-python
- python-dotenv

## Run locally

From the project directory, create and activate a virtual environment, install dependencies, and start the Flask server:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser.

By default, the app checks for a local MySQL connection and uses SQLite if MySQL is unavailable. To select SQLite explicitly, set `DB_BACKEND=sqlite` in a `.env` file in the project directory. SQLite data is stored in `farmer_procurement.db` by default; the path can be changed with `SQLITE_DB_FILE`.

On startup, the app initializes its SQLite schema when SQLite is selected and seeds demo data if there are no farmers in the database. The `farmer_procurement.db` file is persistent, so subsequent runs continue using the existing data.

## Use MySQL (optional)

1. Start MySQL and create the database schema by running `schema.sql` with a MySQL client.
2. Create a `.env` file in the project directory with your connection settings:

   ```dotenv
   DB_BACKEND=mysql
   DB_HOST=localhost
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=your_local_password
   DB_NAME=farmer_procurement
   ```

3. Start the app with `python app.py`.

The MySQL schema must exist before starting the app. Keep `.env` local and do not commit database credentials.

## Using the application

Use the sidebar to switch between the main sections:

1. **Dashboard** - review current procurement and payout summaries.
2. **Farmer Onboarding** - register farmers and search the directory.
3. **Slot & Token Booking** - book a delivery slot for a registered farmer and crop, subject to the farmer's remaining quota.
4. **Assaying & Weighment** - record quality readings and gross/tare weights for an active token. Accepted weighments create a receipt and pending payment record.
5. **DBT Payout Ledger** - review payment records and mark demo payments as settled.

The **Reset Mock Database** button restores the demo dataset. This deletes existing records in the selected database and replaces them with mock data; do not use it with data you need to keep.

## API overview

The Flask server exposes these JSON endpoints:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check database connectivity and record counts |
| `GET` | `/api/crops` | Get crop rates and quality limits |
| `POST` | `/api/demo/reset` | Replace database contents with demo data |
| `GET`, `POST` | `/api/farmers` | List/search farmers or register a farmer |
| `GET` | `/api/centers` | List available procurement centers |
| `GET`, `POST` | `/api/tokens` | List or book procurement tokens |
| `PATCH` | `/api/tokens/<token_code>/status` | Update a token's status |
| `GET`, `POST` | `/api/weighments` | List weighments or record one for an active token |
| `GET` | `/api/payments` | List payment records |
| `POST` | `/api/payments/<receipt_code>/settle` | Mark a payment settled in the demo ledger |
| `GET` | `/api/dashboard` | Get dashboard summary statistics |

For example, check the running server and selected database backend with:

```powershell
Invoke-RestMethod http://127.0.0.1:5000/api/health
```

## Project layout

| File | Description |
| --- | --- |
| `app.py` | Flask application, API routes, and procurement rules |
| `database.py` | SQLite/MySQL connection handling, schema initialization, and demo seeding |
| `schema.sql` | MySQL database schema |
| `mock_data.py` | Demo farmers, centers, tokens, weighments, and payments |
| `index.html` | Dashboard page structure |
| `style.css` | Dashboard styles |
| `script.js` | Browser-side interactions and API calls |
| `requirements.txt` | Python package dependencies |

## Notes

- This project is intended as a local/demo procurement management application. It has no authentication or authorization layer; do not expose it to an untrusted network or use it to store real farmer identity, banking, or payment data without appropriate security controls.
- The Flask development server is configured for local use at `127.0.0.1:5000`.
