// =============================================
// AGRIPROCURE - FRONTEND + FLASK + MYSQL/SQLITE
// =============================================

const API_URL = window.location.port === "5000" ? "" : "http://127.0.0.1:5000";

const CROP_RULES = {
  Paddy: { rate: 3100, maxMoisture: 17.0, maxForeign: 2.0 },
  Wheat: { rate: 2425, maxMoisture: 12.0, maxForeign: 2.0 },
  Maize: { rate: 2225, maxMoisture: 14.0, maxForeign: 2.0 },
  Soybean: { rate: 4892, maxMoisture: 12.0, maxForeign: 2.0 }
};

let state = {
  farmers: [],
  centers: [],
  tokens: [],
  weighments: [],
  payments: [],
  dashboard: {
    total_farmers: 0,
    active_tokens: 0,
    completed_tokens: 0,
    total_quantity: 0,
    total_paid: 0,
    pending_payout: 0,
    crop_breakdown: [],
    db_backend: "sqlite"
  },
  filters: {
    farmerQuery: "",
    tokenStatus: "ALL",
    paymentStatus: "ALL"
  }
};

let toastTimer = null;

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

  if (toastTimer) {
    clearTimeout(toastTimer);
  }

  toast.textContent = message;
  toast.style.background = isError ? "#991b1b" : "#111827";
  toast.classList.add("show");

  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3400);
}

function switchTab(tabId) {
  document.querySelectorAll(".nav-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === tabId);
  });

  document.querySelectorAll(".tab-panel").forEach(p => {
    p.classList.toggle("active", p.id === tabId);
  });

  const activeBtn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
  const pageTitle = document.getElementById("pageTitle");
  if (activeBtn && pageTitle) {
    pageTitle.textContent = activeBtn.textContent.replace(/^[^\w]+/, "").trim();
  }
}

function getStatusBadgeClass(status) {
  if (status === "Completed" || status === "Settled") return "success";
  if (status === "In Progress" || status === "Scheduled") return "info";
  if (status === "Cancelled") return "danger";
  return "pending";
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
      result.message || result.detail || "Something went wrong. Please try again."
    );
  }

  return result;
}

// =============================================
// LOAD DATA FROM BACKEND
// =============================================

async function loadData(showMessage = false) {
  const badge = document.getElementById("dbStatusBadge");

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

    state.farmers = farmers.map(f => ({
      id: Number(f.id),
      farmerCode: f.farmer_code,
      name: f.name,
      aadhaar: f.aadhaar_ref || "",
      phone: f.phone || "",
      village: f.village,
      acres: Number(f.acres),
      usedQuota: Number(f.used_quota || 0),
      maxQuota: Number(f.max_quota || f.acres * 21),
      remainingQuota: Number(f.remaining_quota ?? f.acres * 21),
      tokenCount: Number(f.token_count || 0),
      bank: f.bank_ref || ""
    }));

    state.tokens = tokens.map(t => ({
      id: Number(t.id),
      tokenId: t.token_code,
      crop: t.crop,
      expectedQty: Number(t.expected_qty),
      date: String(t.procurement_date).slice(0, 10),
      slot: t.slot,
      status: t.status,
      farmerId: Number(t.farmer_id),
      farmerCode: t.farmer_code,
      farmerName: t.farmer_name,
      farmerVillage: t.farmer_village || "",
      centerName: t.center_name || "Not assigned"
    }));

    state.weighments = weighments.map(w => ({
      receiptId: w.receipt_code,
      tokenId: w.token_code,
      farmerCode: w.farmer_code || "",
      farmerName: w.farmer_name,
      farmerVillage: w.farmer_village || "",
      centerName: w.center_name || "Mandi Center",
      crop: w.crop,
      moisture: Number(w.moisture),
      foreignMatter: Number(w.foreign_matter || 0),
      grossWeight: Number(w.gross_weight || 0),
      tareWeight: Number(w.tare_weight || 0),
      netWeight: Number(w.net_weight),
      rate: Number(w.rate),
      amount: Number(w.amount),
      createdAt: w.created_at || ""
    }));

    state.payments = payments.map(p => ({
      receiptId: p.receipt_code,
      farmerCode: p.farmer_code || "",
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

    if (badge) {
      badge.classList.remove("error");
      badge.textContent =
        dashboard.db_backend === "mysql"
          ? "● MySQL Connected & IoT Synced"
          : "● Mock SQLite DB Active (12 Farmers)";
    }

    renderAll();
    updateFarmerQuotaHint();
    updateWeighPreview();

    if (showMessage) {
      showToast("Data refreshed successfully!");
    }
  } catch (error) {
    console.error("Database Loading Error:", error);
    if (badge) {
      badge.classList.add("error");
      badge.textContent = "● Backend Offline";
    }
    showToast("Could not load database data: " + error.message, true);
  }
}

// =============================================
// NAVIGATION TAB SWITCHING & FILTERS
// =============================================

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.getElementById("refreshBtn").addEventListener("click", () => loadData(true));

document.getElementById("farmerSearchInput").addEventListener("input", e => {
  state.filters.farmerQuery = e.target.value.trim().toLowerCase();
  renderFarmers();
});

document.getElementById("tokenStatusFilter").addEventListener("change", e => {
  state.filters.tokenStatus = e.target.value;
  renderTokens();
});

document.getElementById("paymentStatusFilter").addEventListener("change", e => {
  state.filters.paymentStatus = e.target.value;
  renderPayments();
});

// =============================================
// 1. FARMER REGISTRATION & QUICK BOOKING
// =============================================

document.getElementById("farmerForm").addEventListener("submit", async e => {
  e.preventDefault();

  const newFarmer = {
    name: document.getElementById("fName").value.trim(),
    aadhaar: document.getElementById("fAadhaar").value.trim(),
    phone: document.getElementById("fPhone").value.trim(),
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
    showToast(`Farmer registered successfully! Code: ${result.farmer_code}`);
  } catch (error) {
    console.error("Farmer Registration Error:", error);
    showToast(error.message, true);
  }
});

window.quickBookForFarmer = function(farmerId) {
  switchTab("tokens");
  const select = document.getElementById("tFarmerSelect");
  if (select) {
    select.value = String(farmerId);
    updateFarmerQuotaHint();
  }
  document.getElementById("tExpectedQty")?.focus();
};

// =============================================
// 2. TOKEN BOOKING & STATUS UPDATES
// =============================================

function updateFarmerQuotaHint() {
  const hint = document.getElementById("farmerQuotaHint");
  const select = document.getElementById("tFarmerSelect");
  if (!hint || !select) return;

  const farmerId = Number(select.value);
  const farmer = state.farmers.find(f => f.id === farmerId);
  if (!farmer) {
    hint.textContent = "";
    return;
  }

  hint.textContent =
    `Land: ${formatNumber(farmer.acres)} ac | ` +
    `Used: ${formatNumber(farmer.usedQuota)} Qtl | ` +
    `Remaining Quota: ${formatNumber(farmer.remainingQuota)} Qtl`;
}

document.getElementById("tFarmerSelect").addEventListener("change", updateFarmerQuotaHint);

document.getElementById("tokenForm").addEventListener("submit", async e => {
  e.preventDefault();

  const farmerId = Number(document.getElementById("tFarmerSelect").value);
  const farmer = state.farmers.find(f => f.id === farmerId);

  if (!farmer) {
    showToast("Please select a valid farmer.", true);
    return;
  }

  const expectedQty = Number(document.getElementById("tExpectedQty").value);
  if (expectedQty <= 0) {
    showToast("Please enter a valid quantity.", true);
    return;
  }

  if (expectedQty > farmer.remainingQuota + 1e-6) {
    showToast(
      `Land quota exceeded! Remaining quota for ${farmer.name}: ${farmer.remainingQuota.toFixed(1)} Qtl.`,
      true
    );
    return;
  }

  const centerId = Number(document.getElementById("tCenterSelect").value);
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
    showToast(`Token ${result.token_code} booked successfully!`);
  } catch (error) {
    console.error("Token Booking Error:", error);
    showToast(error.message, true);
  }
});

window.updateTokenStatus = async function(tokenCode, newStatus) {
  if (newStatus === "Cancelled" && !confirm(`Cancel token ${tokenCode}?`)) {
    return;
  }

  try {
    const result = await apiRequest(
      `/api/tokens/${encodeURIComponent(tokenCode)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus })
      }
    );
    await loadData();
    showToast(result.message);
  } catch (error) {
    console.error("Status Update Error:", error);
    showToast(error.message, true);
  }
};

window.goToWeighment = function(tokenCode) {
  switchTab("weighment");
  const select = document.getElementById("wTokenSelect");
  if (select) {
    select.value = tokenCode;
    updateWeighPreview();
  }
  document.getElementById("wMoisture")?.focus();
};

// =============================================
// 3. LIVE WEIGHMENT PREVIEW & SUBMISSION
// =============================================

function updateWeighPreview() {
  const tokenId = document.getElementById("wTokenSelect").value;
  const token = state.tokens.find(t => t.tokenId === tokenId);
  const moisture = Number(document.getElementById("wMoisture").value);
  const foreign = Number(document.getElementById("wForeign").value);
  const gross = Number(document.getElementById("wGross").value) || 0;
  const tare = Number(document.getElementById("wTare").value) || 0;
  const net = Math.max(0, gross - tare);

  const rule = token ? CROP_RULES[token.crop] : null;
  const rate = rule ? rule.rate : 0;
  const payout = net * rate;

  const preview = document.getElementById("weighPreview");
  if (!preview) return;

  let qualityNote = "Select an active token to view crop norms.";
  let isInvalid = false;

  if (rule) {
    qualityNote = `Limits: Moisture ≤ ${rule.maxMoisture}%, Foreign ≤ ${rule.maxForeign}%`;
    const moistureInput = document.getElementById("wMoisture").value;
    if (moistureInput !== "" && moisture > rule.maxMoisture) {
      qualityNote = `⚠ Moisture ${moisture}% exceeds ${token.crop} limit (${rule.maxMoisture}%)`;
      isInvalid = true;
    } else if (foreign > rule.maxForeign) {
      qualityNote = `⚠ Foreign matter ${foreign}% exceeds limit (${rule.maxForeign}%)`;
      isInvalid = true;
    }
  }

  preview.classList.toggle("invalid", isInvalid);
  preview.innerHTML = `
    <div>
      Net Weight: <strong>${net.toFixed(2)} Qtl</strong> |
      MSP Rate: <strong>₹${formatMoney(rate)}/Qtl</strong> |
      Est. Payout: <strong>₹${formatMoney(payout)}</strong>
    </div>
    <small>${escapeHTML(qualityNote)}</small>
  `;
}

["wTokenSelect", "wMoisture", "wForeign", "wGross", "wTare"].forEach(id => {
  const element = document.getElementById(id);
  if (element) {
    element.addEventListener("input", updateWeighPreview);
    element.addEventListener("change", updateWeighPreview);
  }
});

document.getElementById("weighmentForm").addEventListener("submit", async e => {
  e.preventDefault();

  const tokenId = document.getElementById("wTokenSelect").value;
  const token = state.tokens.find(t => t.tokenId === tokenId);
  if (!token) {
    showToast("Please select a pending or active token.", true);
    return;
  }

  const moisture = Number(document.getElementById("wMoisture").value);
  const foreignMatter = Number(document.getElementById("wForeign").value || 0);
  const gross = Number(document.getElementById("wGross").value);
  const tare = Number(document.getElementById("wTare").value);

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

  if (foreignMatter < 0 || foreignMatter > rule.maxForeign) {
    showToast(
      `Quality Rejected! Maximum foreign matter is ${rule.maxForeign}%.`,
      true
    );
    return;
  }

  if (gross <= tare || tare < 0) {
    showToast("Gross weight must be greater than tare weight.", true);
    return;
  }

  try {
    const result = await apiRequest("/api/weighments", {
      method: "POST",
      body: JSON.stringify({
        token_code: token.tokenId,
        moisture,
        foreign_matter: foreignMatter,
        gross_weight: gross,
        tare_weight: tare
      })
    });

    e.target.reset();
    document.getElementById("wForeign").value = "0.6";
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
// 4. WEIGHMENT SLIP MODAL
// =============================================

window.openSlipModal = function(receiptId) {
  const w = state.weighments.find(item => item.receiptId === receiptId);
  if (!w) return;

  const payment = state.payments.find(p => p.receiptId === receiptId);
  const modal = document.getElementById("slipModal");
  const body = document.getElementById("slipModalBody");

  body.innerHTML = `
    <div class="slip-row"><span>Receipt ID</span><strong>${escapeHTML(w.receiptId)}</strong></div>
    <div class="slip-row"><span>Token #</span><strong>${escapeHTML(w.tokenId)}</strong></div>
    <div class="slip-row"><span>Farmer</span><strong>${escapeHTML(w.farmerName)} (${escapeHTML(w.farmerCode)})</strong></div>
    <div class="slip-row"><span>Center</span><span>${escapeHTML(w.centerName)}</span></div>
    <div class="slip-row"><span>Commodity</span><span>${escapeHTML(w.crop)} @ ₹${formatMoney(w.rate)}/Qtl</span></div>
    <div class="slip-row"><span>Moisture / Foreign Matter</span><span>${formatNumber(w.moisture)}% / ${formatNumber(w.foreignMatter)}%</span></div>
    <div class="slip-row"><span>Gross / Tare Weight</span><span>${formatNumber(w.grossWeight)} / ${formatNumber(w.tareWeight)} Qtl</span></div>
    <div class="slip-row"><span>Net Weight</span><strong>${formatNumber(w.netWeight)} Qtl</strong></div>
    <div class="slip-row"><span>DBT Status</span><span>${escapeHTML(payment ? payment.status : "Pending")}</span></div>
    <div class="slip-total">
      <span>Total Payable</span>
      <span>₹${formatMoney(w.amount)}</span>
    </div>
  `;
  modal.hidden = false;
};

document.getElementById("closeSlipModalBtn").addEventListener("click", () => {
  document.getElementById("slipModal").hidden = true;
});

document.getElementById("slipModal").addEventListener("click", e => {
  if (e.target.id === "slipModal") {
    e.currentTarget.hidden = true;
  }
});

document.getElementById("printSlipBtn").addEventListener("click", () => {
  window.print();
});

// =============================================
// 5. PAYMENT SETTLEMENT & MOCK RESET
// =============================================

window.settlePayment = async function(receiptId) {
  const confirmed = confirm("Mark this DBT payment as Settled?");
  if (!confirmed) return;

  try {
    const result = await apiRequest(
      `/api/payments/${encodeURIComponent(receiptId)}/settle`,
      { method: "POST" }
    );
    await loadData();
    showToast(`DBT payment settled! Reference: ${result.reference}`);
  } catch (error) {
    console.error("Payment Settlement Error:", error);
    showToast(error.message, true);
  }
};

document.getElementById("resetDemoBtn").addEventListener("click", async () => {
  const confirmed = confirm(
    "Restore the mock database with the 12 sample farmers, tokens, weighments, and payments?"
  );
  if (!confirmed) return;

  try {
    const result = await apiRequest("/api/demo/reset", { method: "POST" });
    await loadData();
    showToast(result.message);
  } catch (error) {
    console.error("Mock Reset Error:", error);
    showToast(error.message, true);
  }
});

// =============================================
// 6. RENDER FUNCTIONS
// =============================================

function renderDashboard() {
  document.getElementById("kpiFarmers").textContent = state.dashboard.total_farmers ?? 0;
  document.getElementById("kpiTokens").textContent = state.dashboard.active_tokens ?? 0;
  document.getElementById("kpiCompletedTokens").textContent =
    `${state.dashboard.completed_tokens ?? 0} Completed Lots`;
  document.getElementById("kpiQuantity").textContent =
    formatNumber(state.dashboard.total_quantity);
  document.getElementById("kpiPayout").textContent =
    `₹${formatMoney(state.dashboard.total_paid)}`;
  document.getElementById("kpiPendingPayout").textContent =
    `Pending: ₹${formatMoney(state.dashboard.pending_payout)}`;

  const breakdown = state.dashboard.crop_breakdown || [];
  document.getElementById("cropBreakdownBody").innerHTML = breakdown.length
    ? breakdown.map(item => `
        <tr>
          <td><strong>${escapeHTML(item.crop)}</strong></td>
          <td>${item.lots}</td>
          <td>${formatNumber(item.quantity)} Qtl</td>
          <td><strong>₹${formatMoney(item.amount)}</strong></td>
        </tr>
      `).join("")
    : `<tr><td colspan="4">No completed weighments yet.</td></tr>`;
}

function renderFarmers() {
  const q = state.filters.farmerQuery;
  const filtered = q
    ? state.farmers.filter(f =>
        `${f.farmerCode} ${f.name} ${f.village} ${f.aadhaar} ${f.phone}`
          .toLowerCase()
          .includes(q)
      )
    : state.farmers;

  document.getElementById("farmerCountLabel").textContent = filtered.length;

  document.getElementById("farmerTableBody").innerHTML = filtered.length
    ? filtered.map(f => `
        <tr>
          <td><strong>${escapeHTML(f.farmerCode)}</strong></td>
          <td>
            ${escapeHTML(f.name)}
            <br>
            <small class="muted-text">
              ${escapeHTML(f.village)}${f.phone ? ` · ${escapeHTML(f.phone)}` : ""}
            </small>
          </td>
          <td>${formatNumber(f.acres)} ac</td>
          <td>
            ${formatNumber(f.usedQuota)} / ${formatNumber(f.maxQuota)} Qtl
            <br>
            <small class="muted-text">Rem: ${formatNumber(f.remainingQuota)} Qtl</small>
          </td>
          <td>${escapeHTML(f.bank || "Not provided")}</td>
          <td>
            <button
              class="btn-mini outline"
              onclick="quickBookForFarmer(${f.id})"
              title="Book token for ${escapeHTML(f.name)}"
            >
              + Token
            </button>
          </td>
        </tr>
      `).join("")
    : `<tr><td colspan="6">No matching farmers found.</td></tr>`;

  const currentVal = document.getElementById("tFarmerSelect").value;
  document.getElementById("tFarmerSelect").innerHTML = state.farmers.length
    ? `
      <option value="">Select Farmer</option>
      ${state.farmers.map(f => `
        <option value="${f.id}">
          ${escapeHTML(f.farmerCode)} - ${escapeHTML(f.name)} (${escapeHTML(f.village)} · Rem: ${formatNumber(f.remainingQuota)} Qtl)
        </option>
      `).join("")}
    `
    : `<option value="">No farmers available</option>`;
  if (currentVal) {
    document.getElementById("tFarmerSelect").value = currentVal;
  }
}

function renderCentersDropdown() {
  const select = document.getElementById("tCenterSelect");
  if (!select) return;

  const currentVal = select.value;
  select.innerHTML = state.centers.length
    ? `
      <option value="">Select Procurement Center</option>
      ${state.centers.map(c => `
        <option value="${c.id}">
          ${escapeHTML(c.name)} - ${escapeHTML(c.location)}
        </option>
      `).join("")}
    `
    : `<option value="">No centers available</option>`;
  if (currentVal) {
    select.value = currentVal;
  }
}

function renderTokens() {
  const statusFilter = state.filters.tokenStatus;
  const filtered = statusFilter === "ALL"
    ? state.tokens
    : state.tokens.filter(t => t.status === statusFilter);

  document.getElementById("tokenTableBody").innerHTML = filtered.length
    ? filtered.map(t => {
        let actions = "—";
        if (t.status === "Pending") {
          actions = `
            <div class="action-group">
              <button class="btn-mini outline" onclick="updateTokenStatus('${escapeHTML(t.tokenId)}', 'Scheduled')">Schedule</button>
              <button class="btn-mini" onclick="goToWeighment('${escapeHTML(t.tokenId)}')">Weigh</button>
              <button class="btn-mini danger" onclick="updateTokenStatus('${escapeHTML(t.tokenId)}', 'Cancelled')">Cancel</button>
            </div>
          `;
        } else if (t.status === "Scheduled") {
          actions = `
            <div class="action-group">
              <button class="btn-mini outline" onclick="updateTokenStatus('${escapeHTML(t.tokenId)}', 'In Progress')">At Gate</button>
              <button class="btn-mini" onclick="goToWeighment('${escapeHTML(t.tokenId)}')">Weigh</button>
              <button class="btn-mini danger" onclick="updateTokenStatus('${escapeHTML(t.tokenId)}', 'Cancelled')">Cancel</button>
            </div>
          `;
        } else if (t.status === "In Progress") {
          actions = `
            <div class="action-group">
              <button class="btn-mini" onclick="goToWeighment('${escapeHTML(t.tokenId)}')">Weigh Now</button>
            </div>
          `;
        }

        return `
          <tr>
            <td><strong>${escapeHTML(t.tokenId)}</strong></td>
            <td>
              ${escapeHTML(t.farmerName)}
              <br>
              <small class="muted-text">${escapeHTML(t.centerName)}</small>
            </td>
            <td>${escapeHTML(t.crop)} (${formatNumber(t.expectedQty)} Qtl)</td>
            <td>
              ${escapeHTML(t.date)}
              <br>
              <small class="muted-text">${escapeHTML((t.slot || "").split("(")[0])}</small>
            </td>
            <td>
              <span class="badge ${getStatusBadgeClass(t.status)}">
                ${escapeHTML(t.status)}
              </span>
            </td>
            <td>${actions}</td>
          </tr>
        `;
      }).join("")
    : `<tr><td colspan="6">No tokens match the selected filter.</td></tr>`;

  const pendingTokens = state.tokens.filter(
    t => !["Completed", "Cancelled"].includes(t.status)
  );
  const currentWeighToken = document.getElementById("wTokenSelect").value;
  document.getElementById("wTokenSelect").innerHTML = pendingTokens.length
    ? `
      <option value="">Select Token</option>
      ${pendingTokens.map(t => `
        <option value="${escapeHTML(t.tokenId)}">
          ${escapeHTML(t.tokenId)} - ${escapeHTML(t.farmerName)} (${escapeHTML(t.crop)}, ${t.status})
        </option>
      `).join("")}
    `
    : `<option value="">No pending tokens</option>`;
  if (currentWeighToken) {
    document.getElementById("wTokenSelect").value = currentWeighToken;
  }
}

function renderWeighments() {
  document.getElementById("weighmentTableBody").innerHTML = state.weighments.length
    ? state.weighments.map(w => `
        <tr>
          <td><strong>${escapeHTML(w.receiptId)}</strong></td>
          <td>
            ${escapeHTML(w.tokenId)}
            <br>
            <small class="muted-text">${escapeHTML(w.farmerName)} (${escapeHTML(w.crop)})</small>
          </td>
          <td>
            ${formatNumber(w.moisture)}% M
            <br>
            <small class="muted-text">${formatNumber(w.foreignMatter)}% FM</small>
          </td>
          <td>${formatNumber(w.netWeight)} Qtl</td>
          <td><strong>₹${formatMoney(w.amount)}</strong></td>
          <td>
            <button class="btn-mini outline" onclick="openSlipModal('${escapeHTML(w.receiptId)}')">
              Slip
            </button>
          </td>
        </tr>
      `).join("")
    : `<tr><td colspan="6">No weighment records yet.</td></tr>`;
}

function renderPayments() {
  const filter = state.filters.paymentStatus;
  const filtered = filter === "ALL"
    ? state.payments
    : state.payments.filter(p => p.status === filter);

  const pendingTotal = state.payments
    .filter(p => p.status === "Pending")
    .reduce((acc, p) => acc + p.amount, 0);
  const settledTotal = state.payments
    .filter(p => p.status === "Settled")
    .reduce((acc, p) => acc + p.amount, 0);

  document.getElementById("paymentSummary").textContent =
    `Settled: ₹${formatMoney(settledTotal)} | Pending: ₹${formatMoney(pendingTotal)}`;

  document.getElementById("paymentTableBody").innerHTML = filtered.length
    ? filtered.map(p => `
        <tr>
          <td><strong>${escapeHTML(p.receiptId)}</strong></td>
          <td>${escapeHTML(p.farmerName)}</td>
          <td>${escapeHTML(p.bank)}</td>
          <td>${escapeHTML(p.crop)} — ${formatNumber(p.netWeight)} Qtl</td>
          <td><strong>₹${formatMoney(p.amount)}</strong></td>
          <td>
            <span class="badge ${getStatusBadgeClass(p.status)}">
              ${escapeHTML(p.status)}
            </span>
          </td>
          <td>
            ${
              p.status === "Settled"
                ? `
                  <span style="color:#166534;font-weight:600">✓ Settled</span>
                  <br>
                  <small class="muted-text">${escapeHTML(p.reference)}</small>
                `
                : `
                  <button class="btn-pay" onclick="settlePayment('${escapeHTML(p.receiptId)}')">
                    Release DBT
                  </button>
                `
            }
          </td>
        </tr>
      `).join("")
    : `<tr><td colspan="7">No payment records match the filter.</td></tr>`;
}

function renderAll() {
  renderDashboard();
  renderFarmers();
  renderCentersDropdown();
  renderTokens();
  renderWeighments();
  renderPayments();
}

// =============================================
// SET DEFAULT PROCUREMENT DATE & INITIALIZE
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

document.addEventListener("DOMContentLoaded", async () => {
  setDefaultDate();
  await loadData();
  updateWeighPreview();
});
