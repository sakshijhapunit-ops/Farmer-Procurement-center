import os
import mysql.connector
from dotenv import load_dotenv

load_dotenv()


def get_connection():
    try:
        connection = mysql.connector.connect(
            host=os.getenv("DB_HOST", "localhost"),
            user=os.getenv("DB_USER", "root"),
            password=os.getenv("DB_PASSWORD", ""),
            database=os.getenv("DB_NAME", "farmer_procurement"),
            port=int(os.getenv("DB_PORT", "3306"))
        )

        return connection

    except mysql.connector.Error as error:
        print("Database connection error:", error)
        raise
