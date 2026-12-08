
CREATE DATABASE IF NOT EXISTS farmer_procurement;

USE farmer_procurement;

-- 1. Farmers Table
CREATE TABLE IF NOT EXISTS farmers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    farmer_code VARCHAR(30) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    aadhaar_ref VARCHAR(30),
    phone VARCHAR(20),
    village VARCHAR(100),
    acres DECIMAL(10,2) NOT NULL,
    bank_ref VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Procurement Centers
CREATE TABLE IF NOT EXISTS centers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    center_name VARCHAR(150) NOT NULL,
    location VARCHAR(200) NOT NULL,
    available BOOLEAN DEFAULT TRUE
);

-- 3. Procurement Tokens
CREATE TABLE IF NOT EXISTS tokens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    token_code VARCHAR(30) UNIQUE NOT NULL,
    farmer_id INT NOT NULL,
    center_id INT,
    crop VARCHAR(50) NOT NULL,
    expected_qty DECIMAL(10,2) NOT NULL,
    procurement_date DATE NOT NULL,
    slot VARCHAR(100) NOT NULL,
    status VARCHAR(30) DEFAULT 'Pending',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (farmer_id) REFERENCES farmers(id),
    FOREIGN KEY (center_id) REFERENCES centers(id)
);

-- 4. Weighment Records
CREATE TABLE IF NOT EXISTS weighments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    receipt_code VARCHAR(30) UNIQUE NOT NULL,
    token_id INT NOT NULL UNIQUE,
    moisture DECIMAL(5,2) NOT NULL,
    foreign_matter DECIMAL(5,2) DEFAULT 0.00,
    gross_weight DECIMAL(10,2) NOT NULL,
    tare_weight DECIMAL(10,2) NOT NULL,
    net_weight DECIMAL(10,2) NOT NULL,
    rate DECIMAL(10,2) NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (token_id) REFERENCES tokens(id)
);

-- 5. Payment Records
CREATE TABLE IF NOT EXISTS payments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    receipt_code VARCHAR(30) UNIQUE NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    status VARCHAR(30) DEFAULT 'Pending',
    payment_reference VARCHAR(60),
    paid_at TIMESTAMP NULL,
    FOREIGN KEY (receipt_code) REFERENCES weighments(receipt_code)
);

-- Demo procurement centers
INSERT INTO centers (center_name, location)
SELECT 'Dongargarh Procurement Center', 'Dongargarh'
WHERE NOT EXISTS (
    SELECT 1 FROM centers
    WHERE center_name = 'Dongargarh Procurement Center'
);

INSERT INTO centers (center_name, location)
SELECT 'Chhuriya Procurement Center', 'Chhuriya'
WHERE NOT EXISTS (
    SELECT 1 FROM centers
    WHERE center_name = 'Chhuriya Procurement Center'
);
