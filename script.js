
// =============================================
// AGRIPROCURE - FRONTEND + FLASK + MYSQL
// =============================================

const API_URL = "http://127.0.0.1:5000";

// MSP Rates & Maximum Moisture Rules
const CROP_RULES = {
  Paddy: { rate: 3100, maxMoisture: 17.0 },
  Wheat: { rate: 2425, maxMoisture: 12.0 },
  Maize: { rate: 2225, maxMoisture: 14.0 },
  Soybean: { rate: 4892, maxMoisture: 12.0 }
};

// Database-backed application state
let state = {
  farmers: [],
  tokens: [],
  weighments: [],
  payments: [],
  dashboard: {
    total_farmers: 0,
    active_tokens: 0,
    total_quantity: 0,
    total_paid: 0
  }
};


// =============================================
// HELPER FUNCTIONS
// =============================================

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-IN", {
    maximumFractionDigits: 2
  });
}

function formatNumber(value) {
  return Number(value || 0).toFixed(2);
}

function showToast(message, isError = false) {
  const toast = document.getElementById("toast");

  if (!toast) return;

  toast.textContent = message;
  toast.style.background = isError ? "#991b1b" : "#111827";
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 3200);
}


// =============================================
// API REQUEST HELPER
// =============================================

async function apiRequest(endpoint, options = {}) {
  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error("Invalid response received from backend.");
  }

  if (!response.ok) {
    throw new Error(
      result.message ||
      result.detail ||
      "Something went wrong. Please try again."
    );
  }

  return result;
}


// =============================================
// LOAD DATA FROM MYSQL DATABASE
// =============================================

async function loadData(showMessage = false) {
  try {
    const [
  farmers,
  centers,
  tokens,
  weighments,
  payments,
  dashboard
] = await Promise.all([
  apiRequest("/api/farmers"),
  apiRequest("/api/centers"),
  apiRequest("/api/tokens"),
  apiRequest("/api/weighments"),
  apiRequest("/api/payments"),
  apiRequest("/api/dashboard")
]);

state.centers = centers.map(c => ({
  id: Number(c.id),
  name: c.center_name,
  location: c.location
}));

    // Normalize farmer data
    state.farmers = farmers.map(f => ({
      id: Number(f.id),
      farmerCode: f.farmer_code,
      name: f.name,
      aadhaar: f.aadhaar_ref || "",
      village: f.village,
      acres: Number(f.acres),
      bank: f.bank_ref || ""
    }));

    // Normalize token data
    state.tokens = tokens.map(t => ({
      tokenId: t.token_code,
      crop: t.crop,
      expectedQty: Number(t.expected_qty),
      date: String(t.procurement_date).slice(0, 10),
      slot: t.slot,
      status: t.status,
      farmerCode: t.farmer_code,
      farmerName: t.farmer_name,
      centerName: t.center_name || "Not assigned"
    }));

    // Normalize weighment data
    state.weighments = weighments.map(w => ({
      receiptId: w.receipt_code,
      tokenId: w.token_code,
      farmerName: w.farmer_name,
      crop: w.crop,
      moisture: Number(w.moisture),
      netWeight: Number(w.net_weight),
      rate: Number(w.rate),
      amount: Number(w.amount)
    }));

    // Normalize payment data
    state.payments = payments.map(p => ({
      receiptId: p.receipt_code,
      farmerName: p.farmer_name,
      bank: p.bank_ref || "Not provided",
      crop: p.crop,
      netWeight: Number(p.net_weight),
      amount: Number(p.amount),
      status: p.status,
      reference: p.payment_reference || "",
      paidAt: p.paid_at || ""
    }));

    state.dashboard = dashboard;

    renderAll();

    // PROCUREMENT CENTER DROPDOWN

     document.getElementById("tCenterSelect").innerHTML =
       state.centers.length
       ?    `
         <option value="">Select Procurement Center</option>
         ${state.centers.map(c => `
          <option value="${c.id}">
          ${escapeHTML(c.name)} - ${escapeHTML(c.location)}
          </option>
      `  ).join("")}
    `
    : `<option value="">No centers available</option>`;
    updateWeighPreview();

    if (showMessage) {
      showToast("Data refreshed successfully from MySQL!");
    }

  } catch (error) {
    console.error("Database Loading Error:", error);

    showToast(
      "Could not load database data: " + error.message,
      true
    );
  }
}


// =============================================
// NAVIGATION TAB SWITCHING
// =============================================

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {

    document.querySelectorAll(".nav-btn")
      .forEach(b => b.classList.remove("active"));

    document.querySelectorAll(".tab-panel")
      .forEach(p => p.classList.remove("active"));

    btn.classList.add("active");

    const tabId = btn.dataset.tab;
    const targetPanel = document.getElementById(tabId);

    if (targetPanel) {
      targetPanel.classList.add("active");
    }

    const pageTitle = document.getElementById("pageTitle");

    if (pageTitle) {
      pageTitle.textContent = btn.textContent.replace(/^[^\w]+/, "");
    }
  });
});


// =============================================
// 1. FARMER REGISTRATION
// =============================================

document.getElementById("farmerForm").addEventListener("submit", async e => {

  e.preventDefault();

  const newFarmer = {
    name: document.getElementById("fName").value.trim(),
    aadhaar: document.getElementById("fAadhaar").value.trim(),
    village: document.getElementById("fVillage").value.trim(),
    acres: Number(document.getElementById("fAcres").value),
    bank: document.getElementById("fBank").value.trim()
  };

  try {

    const result = await apiRequest("/api/farmers", {
      method: "POST",
      body: JSON.stringify(newFarmer)
    });

    e.target.reset();

    await loadData();

    showToast(
      `Farmer registered successfully! Code: ${result.farmer_code}`
    );

  } catch (error) {

    console.error("Farmer Registration Error:", error);
    showToast(error.message, true);

  }
});


// =============================================
// 2. TOKEN BOOKING
// =============================================

document.getElementById("tokenForm").addEventListener("submit", async e => {

  e.preventDefault();

  const farmerId = Number(
    document.getElementById("tFarmerSelect").value
  );

  const farmer = state.farmers.find(
    f => f.id === farmerId
  );

  if (!farmer) {
    showToast("Please select a valid farmer.", true);
    return;
  }

  const expectedQty = Number(
    document.getElementById("tExpectedQty").value
  );

  const maxQuota = farmer.acres * 21;

  if (expectedQty <= 0) {
    showToast("Please enter a valid quantity.", true);
    return;
  }

  if (expectedQty > maxQuota) {
    showToast(
      `Land quota exceeded! Maximum allowed: ${maxQuota.toFixed(1)} Qtl.`,
      true
    );
    return;
  }

 const centerId = Number(
  document.getElementById("tCenterSelect").value
);

if (!centerId) {
  showToast("Please select a procurement center.", true);
  return;
}

const newToken = {
  farmer_id: farmer.id,
  center_id: centerId,
  crop: document.getElementById("tCrop").value,
  expected_qty: expectedQty,
  date: document.getElementById("tDate").value,
  slot: document.getElementById("tSlot").value
};

  try {

    const result = await apiRequest("/api/tokens", {
      method: "POST",
      body: JSON.stringify(newToken)
    });

    e.target.reset();

    setDefaultDate();

    await loadData();

    showToast(
      `Token ${result.token_code} booked successfully!`
    );

  } catch (error) {

    console.error("Token Booking Error:", error);
    showToast(error.message, true);

  }
});


// =============================================
// LIVE WEIGHMENT PREVIEW
// =============================================

function updateWeighPreview() {

  const tokenId = document.getElementById("wTokenSelect").value;

  const token = state.tokens.find(
    t => t.tokenId === tokenId
  );

  const gross = Number(
    document.getElementById("wGross").value
  ) || 0;

  const tare = Number(
    document.getElementById("wTare").value
  ) || 0;

  const net = Math.max(0, gross - tare);

  const rate = token
    ? CROP_RULES[token.crop]?.rate || 0
    : 0;

  const payout = net * rate;

  const preview = document.getElementById("weighPreview");

  if (!preview) return;

  preview.innerHTML = `
    Net Weight: <strong>${net.toFixed(2)} Qtl</strong> |
    Rate: <strong>₹${rate}/Qtl</strong> |
    Est. Payout: <strong>₹${formatMoney(payout)}</strong>
  `;
}


// =============================================
// WEIGHMENT PREVIEW EVENT LISTENERS
// =============================================

["wTokenSelect", "wGross", "wTare"].forEach(id => {

  const element = document.getElementById(id);

  if (element) {
    element.addEventListener("input", updateWeighPreview);
    element.addEventListener("change", updateWeighPreview);
  }

});


// =============================================
// 3. WEIGHMENT & QUALITY CHECK
// =============================================

document.getElementById("weighmentForm").addEventListener("submit", async e => {

  e.preventDefault();

  const tokenId = document.getElementById("wTokenSelect").value;

  const token = state.tokens.find(
    t => t.tokenId === tokenId
  );

  if (!token) {
    showToast("Please select a pending token.", true);
    return;
  }

  const moisture = Number(
    document.getElementById("wMoisture").value
  );

  const gross = Number(
    document.getElementById("wGross").value
  );

  const tare = Number(
    document.getElementById("wTare").value
  );

  const rule = CROP_RULES[token.crop];

  if (!rule) {
    showToast("Crop rule not found.", true);
    return;
  }

  if (moisture < 0 || moisture > rule.maxMoisture) {
    showToast(
      `Quality Rejected! Maximum moisture for ${token.crop} is ${rule.maxMoisture}%.`,
      true
    );
    return;
  }

  if (gross <= tare || tare < 0) {
    showToast(
      "Gross weight must be greater than tare weight.",
      true
    );
    return;
  }

  const weighmentData = {
    token_code: token.tokenId,
    moisture: moisture,
    gross_weight: gross,
    tare_weight: tare
  };

  try {

    const result = await apiRequest("/api/weighments", {
      method: "POST",
      body: JSON.stringify(weighmentData)
    });

    e.target.reset();

    await loadData();

    showToast(
      `Weighment approved! Receipt: ${result.receipt_code}. Payment is Pending.`
    );

  } catch (error) {

    console.error("Weighment Error:", error);
    showToast(error.message, true);

  }

});


// =============================================
// 4. PAYMENT SETTLEMENT
// =============================================

window.settlePayment = async function(receiptId) {

  const confirmed = confirm(
    "Mark this demo payment as Settled?"
  );

  if (!confirmed) return;

  try {

    const result = await apiRequest(
      `/api/payments/${encodeURIComponent(receiptId)}/settle`,
      {
        method: "POST"
      }
    );

    await loadData();

    showToast(
      `Demo payment settled! Reference: ${result.reference}`
    );

  } catch (error) {

    console.error("Payment Settlement Error:", error);
    showToast(error.message, true);

  }

};


// =============================================
// 5. RESET BUTTON - REFRESH DATABASE DATA
// =============================================

document.getElementById("resetDemoBtn").addEventListener("click", async () => {

  const confirmed = confirm(
    "Refresh data from MySQL database? This will NOT delete database records."
  );

  if (!confirmed) return;

  await loadData(true);

});


// =============================================
// 6. RENDER ALL DATA ON FRONTEND
// =============================================

function renderAll() {

  // -----------------------------------------
  // DASHBOARD
  // -----------------------------------------

  document.getElementById("kpiFarmers").textContent =
    state.dashboard.total_farmers;

  document.getElementById("kpiTokens").textContent =
    state.dashboard.active_tokens;

  document.getElementById("kpiQuantity").textContent =
    formatNumber(state.dashboard.total_quantity);

  document.getElementById("kpiPayout").textContent =
    `₹${formatMoney(state.dashboard.total_paid)}`;


  // -----------------------------------------
  // FARMERS TABLE
  // -----------------------------------------

  document.getElementById("farmerTableBody").innerHTML =
    state.farmers.length
      ? state.farmers.map(f => `
          <tr>
            <td><strong>${escapeHTML(f.farmerCode)}</strong></td>

            <td>
              ${escapeHTML(f.name)}
              <br>
              <small style="color:#6b7280">
                ${escapeHTML(f.village)}
              </small>
            </td>

            <td>${formatNumber(f.acres)} ac</td>

            <td>${formatNumber(f.acres * 21)} Qtl</td>

            <td>${escapeHTML(f.bank || "Not provided")}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="5">No farmers registered yet.</td></tr>`;


  // -----------------------------------------
  // FARMER DROPDOWN
  // -----------------------------------------

  document.getElementById("tFarmerSelect").innerHTML =
    state.farmers.length
      ? `
        <option value="">Select Farmer</option>
        ${state.farmers.map(f => `
          <option value="${f.id}">
            ${escapeHTML(f.farmerCode)} - ${escapeHTML(f.name)}
            (${formatNumber(f.acres)} ac)
          </option>
        `).join("")}
      `
      : `<option value="">No farmers available</option>`;


  // -----------------------------------------
  // TOKENS TABLE
  // -----------------------------------------

  document.getElementById("tokenTableBody").innerHTML =
    state.tokens.length
      ? state.tokens.map(t => `
          <tr>
            <td><strong>${escapeHTML(t.tokenId)}</strong></td>

            <td>${escapeHTML(t.farmerName)}</td>

            <td>
              ${escapeHTML(t.crop)}
              (${formatNumber(t.expectedQty)} Qtl)
            </td>

            <td>
              ${escapeHTML(t.date)}
              <br>
              <small>${escapeHTML((t.slot || "").split("(")[0])}</small>
            </td>

            <td>
              <span class="badge ${
                t.status === "Completed" ? "success" : "pending"
              }">
                ${escapeHTML(t.status)}
              </span>
            </td>
          </tr>
        `).join("")
      : `<tr><td colspan="5">No tokens booked yet.</td></tr>`;


  // -----------------------------------------
  // PENDING TOKEN DROPDOWN
  // -----------------------------------------

  const pendingTokens = state.tokens.filter(
    t => !["Completed", "Cancelled"].includes(t.status)
  );

  document.getElementById("wTokenSelect").innerHTML =
    pendingTokens.length
      ? `
        <option value="">Select Token</option>
        ${pendingTokens.map(t => `
          <option value="${escapeHTML(t.tokenId)}">
            ${escapeHTML(t.tokenId)} -
            ${escapeHTML(t.farmerName)}
            (${escapeHTML(t.crop)})
          </option>
        `).join("")}
      `
      : `<option value="">No pending tokens</option>`;


  // -----------------------------------------
  // WEIGHMENTS TABLE
  // -----------------------------------------

  document.getElementById("weighmentTableBody").innerHTML =
    state.weighments.length
      ? state.weighments.map(w => `
          <tr>
            <td><strong>${escapeHTML(w.receiptId)}</strong></td>

            <td>
              ${escapeHTML(w.tokenId)}
              (${escapeHTML(w.farmerName)})
            </td>

            <td>${formatNumber(w.moisture)}%</td>

            <td>${formatNumber(w.netWeight)} Qtl</td>

            <td>
              <strong>₹${formatMoney(w.amount)}</strong>
            </td>
          </tr>
        `).join("")
      : `<tr><td colspan="5">No weighment records yet.</td></tr>`;


  // -----------------------------------------
  // PAYMENTS TABLE
  // -----------------------------------------

  document.getElementById("paymentTableBody").innerHTML =
    state.payments.length
      ? state.payments.map(p => `
          <tr>

            <td>
              <strong>${escapeHTML(p.receiptId)}</strong>
            </td>

            <td>${escapeHTML(p.farmerName)}</td>

            <td>${escapeHTML(p.bank)}</td>

            <td>
              ${escapeHTML(p.crop)}
              — ${formatNumber(p.netWeight)} Qtl
            </td>

            <td>
              <strong>₹${formatMoney(p.amount)}</strong>
            </td>

            <td>
              <span class="badge ${
                p.status === "Settled" ? "success" : "pending"
              }">
                ${escapeHTML(p.status)}
              </span>
            </td>

            <td>
              ${
                p.status === "Settled"
                  ? `
                    <span style="color:#166534;font-weight:600">
                      ✓ Settled
                    </span>
                    <br>
                    <small>${escapeHTML(p.reference)}</small>
                  `
                  : `
                    <button
                      class="btn-pay"
                      onclick="settlePayment('${escapeHTML(p.receiptId)}')"
                    >
                      Release DBT
                    </button>
                  `
              }
            </td>

          </tr>
        `).join("")
      : `<tr><td colspan="7">No payment records yet.</td></tr>`;

}


// =============================================
// SET DEFAULT PROCUREMENT DATE
// =============================================

function setDefaultDate() {

  const dateInput = document.getElementById("tDate");

  if (!dateInput) return;

  const today = new Date();

  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");

  dateInput.value = `${year}-${month}-${day}`;

}


// =============================================
// APPLICATION INITIALIZATION
// =============================================

document.addEventListener("DOMContentLoaded", async () => {

  setDefaultDate();

  await loadData();

  updateWeighPreview();

});
