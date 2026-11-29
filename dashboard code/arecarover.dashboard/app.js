const DEFAULT_THRESHOLDS = { min: 30, max: 70 };
const MODERATE_BAND = 5;
const MIN_VALID_SOIL_CONTACT_PERCENT = 5;
const POLL_INTERVAL_MS = 1000;
const HISTORY_REFRESH_MS = 3000;

const recommendations = {
  contact: [
    "Check that the soil moisture probe is in contact with the soil."
  ],
  dry: [
    "Provide appropriate irrigation.",
    "Maintain soil moisture.",
    "Use suitable organic mulching."
  ],
  normal: [
    "Continue regular monitoring.",
    "Maintain the current irrigation schedule."
  ],
  wet: [
    "Stop unnecessary irrigation.",
    "Check soil drainage.",
    "Prevent water stagnation near the roots."
  ]
};

let thresholds = loadThresholds();
let latestReading = null;
let lastReceivedTimestamp = null;
let historyReadings = [];
let serverAvailable = false;
let sensorConnected = false;
let sensorDisconnected = false;
let pollInProgress = false;
let lastHistoryRefresh = 0;
let toastTimeout;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function loadThresholds() {
  try {
    const saved = localStorage.getItem("arecabot.thresholds");
    if (!saved) return { ...DEFAULT_THRESHOLDS };
    const parsed = JSON.parse(saved);
    if (Number.isFinite(parsed.min) && Number.isFinite(parsed.max) &&
        parsed.min >= 0 && parsed.max <= 100 && parsed.min < parsed.max) {
      return { min: parsed.min, max: parsed.max };
    }
  } catch (error) {
    console.warn("Could not load saved soil moisture thresholds.", error);
    showToast("Saved settings could not be loaded. Prototype defaults are in use.");
  }
  return { ...DEFAULT_THRESHOLDS };
}

function saveThresholds() {
  try {
    localStorage.setItem("arecabot.thresholds", JSON.stringify(thresholds));
    $("#settings-saved").textContent = "Saved in this browser";
    $("#settings-saved").classList.add("is-saved");
  } catch (error) {
    console.warn("Could not save soil moisture thresholds.", error);
    $("#settings-saved").textContent = "Session only — browser storage unavailable";
    $("#settings-saved").classList.remove("is-saved");
    showToast("Settings apply for this session, but could not be saved in this browser.");
  }
}

function getCondition(moisturePct) {
  if (moisturePct <= MIN_VALID_SOIL_CONTACT_PERCENT) return "contact";
  if (moisturePct < thresholds.min) return "dry";
  if (moisturePct > thresholds.max) return "wet";
  return "normal";
}

function getRisk(moisturePct, condition) {
  if (condition === "contact") return null;
  if (condition !== "normal") return "high";
  const band = Math.min(MODERATE_BAND, (thresholds.max - thresholds.min) / 2);
  if (moisturePct - thresholds.min <= band || thresholds.max - moisturePct <= band) return "moderate";
  return "low";
}

function formatPercent(value) {
  return Number(value).toFixed(1);
}

function formatTimestamp(timestamp) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function formatTime(timestamp) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Request failed (${response.status}).`);
    return await response.json();
  } finally {
    window.clearTimeout(timeout);
  }
}

function isValidReading(data) {
  return data &&
    Number.isFinite(data.soilMoisture) && data.soilMoisture >= 0 && data.soilMoisture <= 100 &&
    Number.isInteger(data.rawValue) && data.rawValue >= 0 && data.rawValue <= 4095 &&
    typeof data.timestamp === "string";
}

async function refreshDashboard() {
  if (pollInProgress) return;
  pollInProgress = true;
  try {
    const data = await fetchJson("/api/sensor-data");
    serverAvailable = true;
    const hasReading = isValidReading(data);
    sensorConnected = data.connected === true && hasReading;
    sensorDisconnected = data.stale === true;
    if (hasReading) {
      latestReading = {
        moisturePct: data.soilMoisture,
        rawSensorValue: data.rawValue,
        timestamp: data.timestamp
      };
      lastReceivedTimestamp = data.timestamp;
    }

    if (Date.now() - lastHistoryRefresh >= HISTORY_REFRESH_MS) {
      try {
        const history = await fetchJson("/api/history?limit=120");
        if (!Array.isArray(history.readings)) throw new Error("History response is invalid.");
        historyReadings = history.readings.filter((reading) =>
          Number.isFinite(reading.soilMoisture) &&
          reading.soilMoisture >= 0 && reading.soilMoisture <= 100 &&
          Number.isInteger(reading.rawValue) &&
          reading.rawValue >= 0 && reading.rawValue <= 4095 &&
          typeof reading.timestamp === "string"
        ).map((reading) => ({
          moisturePct: reading.soilMoisture,
          rawSensorValue: reading.rawValue,
          timestamp: reading.timestamp
        }));
        lastHistoryRefresh = Date.now();
      } catch (error) {
        console.warn("Could not refresh sensor history.", error);
      }
    }
  } catch (error) {
    serverAvailable = false;
    sensorConnected = false;
    if (error.name !== "AbortError") console.warn("Could not reach the Flask sensor API.", error);
  } finally {
    pollInProgress = false;
    render();
  }
}

function render() {
  renderConnectionStatus();
  renderThresholds();
  if (!latestReading) {
    renderNoReadingState();
    renderChart();
    renderHistory();
    return;
  }

  const moisture = latestReading.moisturePct;
  const condition = getCondition(moisture);
  const risk = getRisk(moisture, condition);
  const waitingForContact = condition === "contact";
  const conditionLabel = waitingForContact
    ? "Waiting for contact"
    : condition.charAt(0).toUpperCase() + condition.slice(1);
  const riskLabel = risk ? risk.charAt(0).toUpperCase() + risk.slice(1) : "Unavailable";
  const atRisk = condition === "dry" || condition === "wet";
  const assessment = { moisture, condition, conditionLabel, risk, riskLabel, atRisk, waitingForContact };

  renderFarmerDashboard(assessment);
  renderRecommendations(condition);
  renderReadingDetails(assessment);
  renderChart();
  renderHistory();
}

function renderConnectionStatus() {
  const indicator = $("#connection-indicator");
  const label = $("#connection-label");
  indicator.classList.toggle("is-online", serverAvailable && sensorConnected);
  indicator.classList.toggle("is-offline", serverAvailable && !sensorConnected);
  indicator.classList.toggle("is-error", !serverAvailable);
  label.textContent = !serverAvailable
    ? "FLASK SERVER UNAVAILABLE"
    : sensorConnected ? "ESP32 CONNECTED"
      : sensorDisconnected ? "SENSOR DISCONNECTED" : "WAITING FOR SENSOR";
  $("#farmer-connection").textContent = !serverAvailable
    ? "Server unavailable"
    : sensorConnected ? "Connected"
      : sensorDisconnected ? "Disconnected" : "Waiting for first reading";
  $("#farmer-data-mode-label").textContent = sensorConnected
    ? "LIVE SENSOR" : latestReading ? "LAST READING" : "WAITING FOR SENSOR";
  $("#farmer-data-mode").classList.toggle("is-live", sensorConnected);
}

function renderNoReadingState() {
  const status = $("#farmer-status");
  status.classList.remove("is-safe", "is-risk", "is-neutral");
  status.classList.add("is-offline");
  $("#farmer-status-title").textContent = serverAvailable ? "WAITING FOR FIRST READING" : "FLASK SERVER UNAVAILABLE";
  $("#farmer-status-message").textContent = serverAvailable
    ? "Tree health will be assessed when the first ESP32 reading arrives."
    : "Start Flask and check that this dashboard is served by the backend.";
  $("#farmer-status-reason").hidden = true;
  $("#farmer-moisture").textContent = "—";
  $("#farmer-condition").textContent = "—";
  $("#farmer-condition-row").classList.remove("is-dry", "is-wet");
  $("#farmer-actions").innerHTML = `<li><span class="farmer-action-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6"/></svg></span><span>Check the ESP32 and Wi-Fi connection.</span></li>`;

  $("#metric-moisture").textContent = "—";
  $("#metric-condition").textContent = "—";
  $("#condition-range").textContent = "Waiting for live data";
  $("#metric-tree-status").textContent = "—";
  $("#tree-reason").textContent = "No current reading";
  $("#metric-risk").textContent = "—";
  $("#risk-description").textContent = "Risk unavailable without a fresh reading";
  $("#gauge-value").textContent = "—";
  $("#gauge-condition").textContent = serverAvailable ? "Offline" : "Unavailable";
  $("#gauge-condition").className = "gauge-condition";
  $("#moisture-gauge").setAttribute("aria-label", "No current live soil moisture data");
  $("#gauge-progress").style.strokeDashoffset = "100";
  $("#gauge-progress").classList.remove("is-dry", "is-wet");
  $("#sample-name").textContent = "No current sensor reading";
  $("#raw-value").textContent = "—";
  $("#soil-status-inline").textContent = "—";
  $("#analysis-condition").textContent = "No fresh reading";
  $("#analysis-description").textContent = serverAvailable
    ? sensorDisconnected
      ? "No ESP32 reading has arrived within the last 30 seconds. Risk assessment will resume when fresh data arrives."
      : "Waiting for the first ESP32 reading. Risk assessment will begin when sensor data arrives."
    : "The dashboard cannot reach Flask. Start the server to resume sensor monitoring.";
  $("#analysis-moisture").textContent = "—";
  $("#analysis-range").textContent = `${thresholds.min}–${thresholds.max}`;
  $("#analysis-risk").textContent = "Unavailable";
  $("#analysis-risk").classList.remove("is-risk");
  $("#health-tree-status").textContent = "UNKNOWN";
  $("#health-status-note").textContent = "No fresh sensor reading";
  $("#tree-status-card").classList.remove("is-risk");
  $("#risk-title").textContent = "Tree health cannot be estimated right now";
  $("#risk-copy").textContent = "Soil moisture alone cannot diagnose disease. Check the sensor connection and inspect the tree directly.";
  $("#risk-explanation").classList.remove("is-risk");
  $$(".risk-level").forEach((element) => element.classList.remove("active"));
  $("#recommendation-subtitle").textContent = "Precautions are paused until a fresh sensor reading arrives.";
  $("#recommendation-list").innerHTML = "<li><span>Check the ESP32 and Wi-Fi connection.</span></li>";
  $("#threshold-callout").innerHTML = "<span>Waiting for a fresh sensor reading.</span>";
  $("#range-marker").style.left = "0%";
  $("#range-marker").classList.remove("is-dry", "is-wet");
  $("#threshold-callout").classList.remove("is-risk");

  $("#last-updated").textContent = lastReceivedTimestamp
    ? `Stale · ${formatTimestamp(lastReceivedTimestamp)}`
    : "No reading received yet";
  $("#last-updated-detail").textContent = lastReceivedTimestamp
    ? `Stale · ${formatTimestamp(lastReceivedTimestamp)}`
    : "No reading received yet";
  ["#condition-dot", "#tree-dot", "#risk-dot", "#soil-status-dot"].forEach((selector) => {
    $(selector).classList.remove("is-dry", "is-wet", "is-moderate");
  });
}

function renderFarmerDashboard({ moisture, condition, conditionLabel, atRisk }) {
  const status = $("#farmer-status");
  status.classList.remove("is-offline");
  status.classList.toggle("is-neutral", condition === "contact");
  status.classList.toggle("is-risk", atRisk);
  status.classList.toggle("is-safe", !atRisk && condition !== "contact");
  $("#farmer-status-title").textContent = condition === "contact"
    ? "NORMAL" : atRisk ? "YOUR TREE IS AT RISK" : "YOUR TREE IS SAFE";
  $("#farmer-status-message").textContent = condition === "contact"
    ? "Waiting for valid soil contact. Risk assessment is not available."
    : atRisk
      ? "Soil moisture is outside the acceptable range."
      : "Soil moisture is within the acceptable range. No moisture-related risk detected.";
  $("#farmer-status-reason").textContent = condition === "dry"
    ? "Soil moisture too low."
    : condition === "wet" ? "Soil moisture too high." : "";
  $("#farmer-status-reason").hidden = !atRisk;
  $("#farmer-moisture").textContent = formatPercent(moisture);
  $("#farmer-condition").textContent = conditionLabel;
  $("#farmer-condition-row").classList.toggle("is-dry", condition === "dry");
  $("#farmer-condition-row").classList.toggle("is-wet", condition === "wet");
  $("#farmer-actions").innerHTML = recommendations[condition].map((item) =>
    `<li><span class="farmer-action-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6"/></svg></span><span>${item}</span></li>`
  ).join("");
}

function renderReadingDetails({ moisture, condition, conditionLabel, risk, riskLabel, atRisk, waitingForContact }) {
  const contactMessage = "Waiting for valid soil contact. Risk assessment is not available.";
  $("#metric-moisture").textContent = formatPercent(moisture);
  $("#gauge-value").textContent = formatPercent(moisture);
  $("#gauge-condition").textContent = conditionLabel;
  $("#gauge-condition").className = `gauge-condition ${atRisk ? `is-${condition}` : ""}`;
  $("#moisture-gauge").setAttribute("aria-label", `Live soil moisture ${formatPercent(moisture)} percent, ${conditionLabel}`);
  $("#gauge-progress").style.strokeDashoffset = String(100 - moisture);
  $("#gauge-progress").classList.toggle("is-dry", condition === "dry");
  $("#gauge-progress").classList.toggle("is-wet", condition === "wet");
  $("#metric-condition").textContent = conditionLabel;
  $("#condition-range").textContent = waitingForContact
    ? contactMessage
    : atRisk
      ? (condition === "dry" ? "Below acceptable range" : "Above acceptable range")
      : "Within acceptable range";
  $("#metric-tree-status").textContent = waitingForContact ? "NORMAL" : atRisk ? "AT RISK" : "SAFE";
  $("#tree-reason").textContent = waitingForContact
    ? contactMessage
    : atRisk
      ? (condition === "dry" ? "Low soil moisture" : "Excess soil moisture")
      : "Moisture within thresholds";
  $("#metric-risk").textContent = waitingForContact ? "Unavailable" : `${riskLabel.toUpperCase()} RISK`;
  $("#risk-description").textContent = waitingForContact
    ? contactMessage
    : risk === "high"
      ? "Moisture outside acceptable range"
      : risk === "moderate" ? "Near a configured threshold" : "Conditions look favorable";
  ["#condition-dot", "#tree-dot", "#risk-dot", "#soil-status-dot"].forEach((selector) => {
    const element = $(selector);
    element.classList.toggle("is-dry", condition === "dry");
    element.classList.toggle("is-wet", condition === "wet");
    element.classList.toggle("is-moderate", risk === "moderate");
  });
  $("#sample-name").textContent = "Live ESP32 reading";
  $("#raw-value").textContent = latestReading.rawSensorValue;
  $("#last-updated").textContent = formatTimestamp(latestReading.timestamp);
  $("#last-updated-detail").textContent = formatTimestamp(latestReading.timestamp);
  $("#soil-status-inline").textContent = conditionLabel;

  const explanation = waitingForContact
    ? contactMessage
    : condition === "dry"
    ? "Soil moisture is below the acceptable range. Low moisture may contribute to water stress; inspect the tree and check its irrigation needs."
    : condition === "wet"
      ? "Soil moisture is above the acceptable range. Persistently wet soil may contribute to root-zone stress; check drainage and inspect the tree."
      : risk === "moderate"
        ? "Soil moisture is acceptable but close to a configured threshold. Continue monitoring for changes."
        : "Soil moisture is within the configured acceptable range. This reading does not confirm overall tree health.";
  $("#analysis-condition").textContent = waitingForContact
    ? "Waiting for valid soil contact"
    : condition === "dry"
      ? "Below acceptable range"
      : condition === "wet" ? "Above acceptable range" : "Within acceptable range";
  $("#analysis-description").textContent = explanation;
  $("#analysis-moisture").textContent = formatPercent(moisture);
  $("#analysis-range").textContent = `${thresholds.min}–${thresholds.max}`;
  $("#analysis-risk").textContent = waitingForContact ? "Unavailable" : riskLabel;
  $("#analysis-risk").classList.toggle("is-risk", atRisk);
  $("#soil-analysis .science-note").hidden = waitingForContact;
  $("#health-tree-status").textContent = waitingForContact ? "NORMAL" : atRisk ? "AT RISK" : "SAFE";
  $("#health-status-note").textContent = waitingForContact
    ? contactMessage
    : atRisk
      ? (condition === "dry" ? "Low soil moisture" : "Excess soil moisture")
      : "Within moisture thresholds";
  $("#tree-status-card").classList.toggle("is-risk", atRisk);
  $("#risk-explanation").classList.toggle("is-risk", atRisk);
  $(".risk-levels").hidden = waitingForContact;
  $(".health-disclaimer").hidden = waitingForContact;
  $("#risk-title").textContent = waitingForContact
    ? contactMessage
    : condition === "dry"
    ? "Low soil moisture may contribute to water stress"
    : condition === "wet"
      ? "Excess soil moisture may stress the root zone"
      : risk === "moderate" ? "Moisture is near a configured threshold" : "Moisture conditions look favorable";
  $("#risk-copy").textContent = waitingForContact
    ? "No tree-health or disease-risk prediction is made from a reading of 5% or below."
    : condition === "dry"
    ? "The reading is below the acceptable range. Check irrigation needs and monitor the tree for water-stress symptoms."
    : condition === "wet"
      ? "The reading is above the acceptable range. Check drainage and inspect around the root zone for persistent water."
      : risk === "moderate"
        ? "The tree remains within the acceptable range, but moisture is close to a limit. Monitor readings and inspect the tree periodically."
        : "The reading is within the acceptable range. This does not confirm overall tree health; continue inspecting the tree as part of routine care.";
  $$(".risk-level").forEach((element) => element.classList.toggle("active", element.dataset.level === risk));

  $("#threshold-inline").textContent = `${thresholds.min}–${thresholds.max}`;
  $("#range-marker").style.left = `${moisture}%`;
  $("#range-marker").classList.toggle("is-dry", condition === "dry");
  $("#range-marker").classList.toggle("is-wet", condition === "wet");
  $("#threshold-callout").classList.toggle("is-risk", atRisk);
  $("#threshold-callout").innerHTML = waitingForContact
    ? `<span>${contactMessage}</span>`
    : `<span class="callout-check"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3.2 3.2L15.5 6"/></svg></span><span>Current reading is <strong>${atRisk ? "outside" : "within"}</strong> the acceptable range.</span>`;
}

function renderRecommendations(condition) {
  if (condition === "contact") {
    $("#recommendation-subtitle").textContent = "Risk assessment is unavailable until valid soil contact is detected.";
    $("#recommendation-list").innerHTML = recommendations.contact.map((item) =>
      `<li><span class="recommendation-check"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8 3 3 6-6"/></svg></span><span>${item}</span></li>`
    ).join("");
    return;
  }
  $("#recommendation-subtitle").textContent = condition === "dry"
    ? "Low soil moisture · help prevent water stress."
    : condition === "wet"
      ? "Excess soil moisture · focus on drainage and root-zone checks."
      : "Normal soil moisture · continue routine farm care.";
  $("#recommendation-list").innerHTML = recommendations[condition].map((item) =>
    `<li><span class="recommendation-check"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8 3 3 6-6"/></svg></span><span>${item}</span></li>`
  ).join("");
}

function renderThresholds() {
  $("#min-threshold-display").textContent = thresholds.min;
  $("#max-threshold-display").textContent = thresholds.max;
  $("#range-min-label").textContent = `${thresholds.min}%`;
  $("#range-max-label").textContent = `${thresholds.max}%`;
  $("#range-zone").style.left = `${thresholds.min}%`;
  $("#range-zone").style.width = `${thresholds.max - thresholds.min}%`;
  $(".range-track").style.background = `linear-gradient(90deg, #f8e9df 0 ${thresholds.min}%, #e8f3e8 ${thresholds.min}% ${thresholds.max}%, #f8e9df ${thresholds.max}% 100%)`;
}

function renderChart() {
  const width = 720;
  const height = 240;
  const left = 39;
  const right = 13;
  const top = 14;
  const bottom = 28;
  const innerWidth = width - left - right;
  const innerHeight = height - top - bottom;
  const y = (value) => top + (100 - value) / 100 * innerHeight;
  const readings = historyReadings;
  const gridLines = [0, 25, 50, 75, 100].map((value) =>
    `<line class="chart-grid-line" x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}"></line><text class="chart-axis-label" x="${left - 9}" y="${y(value) + 3}" text-anchor="end">${value}</text>`
  );
  const thresholdLines = [thresholds.min, thresholds.max].map((value) =>
    `<line class="chart-threshold-line" x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}"></line>`
  );
  $("#chart-grid").innerHTML = `<rect class="chart-range-band" x="${left}" y="${y(thresholds.max)}" width="${innerWidth}" height="${y(thresholds.min) - y(thresholds.max)}"></rect>${gridLines.join("")}${thresholdLines.join("")}`;

  if (readings.length === 0) {
    $("#chart-line").setAttribute("d", "");
    $("#chart-area").setAttribute("d", "");
    $("#chart-points").innerHTML = "";
    $("#chart-labels").innerHTML = "";
    $("#moisture-chart").setAttribute("aria-label", "No live soil moisture history has been received.");
    $("#history-note").textContent = "Waiting for live sensor readings.";
    return;
  }

  const points = readings.map((point, index) => ({
    ...point,
    x: readings.length === 1 ? left + innerWidth / 2 : left + index / (readings.length - 1) * innerWidth,
    y: y(point.moisturePct)
  }));
  const line = points.map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
  const area = `${line} L ${points[points.length - 1].x} ${height - bottom} L ${points[0].x} ${height - bottom} Z`;
  $("#chart-line").setAttribute("d", line);
  $("#chart-area").setAttribute("d", area);
  $("#chart-points").innerHTML = points.map((point, index) =>
    `<circle class="chart-point ${index === points.length - 1 ? "current" : ""}" cx="${point.x}" cy="${point.y}" r="${index === points.length - 1 ? 5 : 3.5}"><title>${formatTimestamp(point.timestamp)}: ${formatPercent(point.moisturePct)}% moisture · ${point.rawSensorValue} raw ADC units</title></circle>`
  ).join("");

  const labelCount = Math.min(6, points.length);
  const labelIndices = Array.from({ length: labelCount }, (_, index) =>
    labelCount === 1 ? points.length - 1 : Math.round(index * (points.length - 1) / (labelCount - 1))
  );
  $("#chart-labels").innerHTML = labelIndices.map((index, labelIndex) =>
    `<text class="chart-time-label" x="${points[index].x}" y="${height - 7}" text-anchor="${labelIndex === 0 ? "start" : labelIndex === labelIndices.length - 1 ? "end" : "middle"}">${formatTime(points[index].timestamp)}</text>`
  ).join("");
  const current = readings[readings.length - 1].moisturePct;
  $("#moisture-chart").setAttribute("aria-label", `Live soil moisture history. Latest ${formatPercent(current)} percent. Acceptable range ${thresholds.min} to ${thresholds.max} percent.`);
  $("#history-note").textContent = sensorConnected
    ? "Live ESP32 readings · history clears when Flask restarts."
    : "Showing recent history only; the sensor is disconnected.";
}

function renderHistory() {
  $("#history-body").innerHTML = historyReadings.slice().reverse().map((point) => {
    const condition = getCondition(point.moisturePct);
    const label = condition === "contact" ? "Waiting for contact" : condition.charAt(0).toUpperCase() + condition.slice(1);
    const isRisk = condition === "dry" || condition === "wet";
    return `<tr><td>${formatTimestamp(point.timestamp)}</td><td><span class="table-moisture">${formatPercent(point.moisturePct)}%</span></td><td>${point.rawSensorValue} <span class="data-source-label">ADC units</span></td><td><span class="condition-badge ${isRisk ? "is-risk" : ""}"><span></span>${label}</span></td><td><span class="data-source-label">ESP32</span></td></tr>`;
  }).join("");
}

function showSettingsError(message) {
  const error = $("#settings-error");
  error.textContent = message;
  error.hidden = false;
}

function clearSettingsError() {
  $("#settings-error").hidden = true;
  $("#settings-error").textContent = "";
}

function applyThresholdSettings() {
  const min = Number($("#min-threshold").value);
  const max = Number($("#max-threshold").value);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max > 100) {
    showSettingsError("Enter thresholds between 0% and 100%.");
    return;
  }
  if (min >= max) {
    showSettingsError("The minimum threshold must be lower than the maximum threshold.");
    return;
  }
  clearSettingsError();
  thresholds = { min, max };
  saveThresholds();
  render();
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("show"), 3600);
}

function setupNavigation() {
  const navLinks = $$(".nav-link[data-section]");
  const sections = navLinks.map((link) => document.getElementById(link.dataset.section)).filter(Boolean);
  const observer = new IntersectionObserver((entries) => {
    const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (!visible) return;
    navLinks.forEach((link) => link.classList.toggle("active", link.dataset.section === visible.target.id));
    const active = navLinks.find((link) => link.dataset.section === visible.target.id);
    if (active) $("#current-page").textContent = active.querySelector("span").textContent;
  }, { rootMargin: "-15% 0px -70% 0px", threshold: [0, .1, .3] });
  sections.forEach((section) => observer.observe(section));

  const sidebar = $("#sidebar");
  const menuButton = $("#menu-button");
  const scrim = $("#sidebar-scrim");
  const closeMenu = () => {
    sidebar.classList.remove("is-open");
    scrim.classList.remove("is-open");
    menuButton.setAttribute("aria-expanded", "false");
  };
  menuButton.addEventListener("click", () => {
    const open = sidebar.classList.toggle("is-open");
    scrim.classList.toggle("is-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  });
  scrim.addEventListener("click", closeMenu);
  navLinks.forEach((link) => link.addEventListener("click", () => {
    const section = document.getElementById(link.dataset.section);
    const disclosure = section && section.closest("details");
    if (disclosure) disclosure.open = true;
    closeMenu();
  }));
}

function initialize() {
  $("#min-threshold").value = thresholds.min;
  $("#max-threshold").value = thresholds.max;
  $("#min-threshold").addEventListener("change", applyThresholdSettings);
  $("#max-threshold").addEventListener("change", applyThresholdSettings);
  $("#reset-thresholds").addEventListener("click", () => {
    thresholds = { ...DEFAULT_THRESHOLDS };
    $("#min-threshold").value = thresholds.min;
    $("#max-threshold").value = thresholds.max;
    clearSettingsError();
    try {
      localStorage.removeItem("arecabot.thresholds");
      $("#settings-saved").textContent = "Using prototype defaults";
      $("#settings-saved").classList.remove("is-saved");
    } catch (error) {
      console.warn("Could not clear saved soil moisture thresholds.", error);
      $("#settings-saved").textContent = "Defaults apply for this session";
      showToast("Defaults were applied, but saved settings could not be cleared.");
    }
    render();
  });
  setupNavigation();
  render();
  refreshDashboard();
  window.setInterval(refreshDashboard, POLL_INTERVAL_MS);
}

initialize();
