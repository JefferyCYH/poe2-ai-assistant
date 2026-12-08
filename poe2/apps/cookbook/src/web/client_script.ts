// SPDX-License-Identifier: GPL-3.0-only
/**
 * Self-hosted progressive-enhancement client script served at `/assets/app.js`.
 * Strictly zero external requests and zero `innerHTML` usage.
 */
export const CLIENT_APP_JS = `"use strict";
(function () {
  function initBrowseFilters() {
    var form = document.getElementById("cookbook-filter-form");
    var list = document.getElementById("entries-list");
    var stats = document.getElementById("cookbook-stats");
    var emptyBanner = document.getElementById("client-empty-state");
    if (!form || !list || !stats) return;

    var qInput = document.getElementById("filter-q");
    var catSel = document.getElementById("filter-category");
    var sevSel = document.getElementById("filter-severity");
    var patchSel = document.getElementById("filter-patch");
    var statusSel = document.getElementById("filter-status");
    var cards = Array.prototype.slice.call(list.querySelectorAll(".entry-card"));
    if (cards.length === 0) return;

    function applyFilter() {
      var qVal = (qInput && qInput.value ? qInput.value : "").trim().toLowerCase();
      var tokens = qVal ? qVal.split(/\\s+/).filter(Boolean) : [];
      var catVal = catSel ? catSel.value : "";
      var sevVal = sevSel ? sevSel.value : "";
      var patchVal = patchSel ? patchSel.value : "";
      var statusVal = statusSel ? statusSel.value : "";
      var shown = 0;

      for (var i = 0; i < cards.length; i += 1) {
        var card = cards[i];
        var ok = true;
        if (catVal && card.getAttribute("data-category") !== catVal) ok = false;
        if (ok && sevVal && card.getAttribute("data-severity") !== sevVal) ok = false;
        if (ok && patchVal && card.getAttribute("data-patch") !== patchVal) ok = false;
        if (ok && statusVal && card.getAttribute("data-status") !== statusVal) ok = false;
        if (ok && tokens.length > 0) {
          var blob = (card.getAttribute("data-search") || "").toLowerCase();
          for (var j = 0; j < tokens.length; j += 1) {
            if (blob.indexOf(tokens[j]) === -1) {
              ok = false;
              break;
            }
          }
        }
        card.hidden = !ok;
        if (ok) shown += 1;
      }

      var total = stats.getAttribute("data-total") || String(cards.length);
      var active = stats.getAttribute("data-active") || "0";
      var lang = stats.getAttribute("data-lang") || "zh";
      stats.textContent =
        lang === "en"
          ? "Showing " + shown + " of " + total + " entries (" + active + " active)"
          : "当前显示 " + shown + " / " + total + " 条机制（其中 " + active + " 条生效中）";
      if (emptyBanner) emptyBanner.hidden = shown > 0;
    }

    if (qInput) qInput.addEventListener("input", applyFilter);
    if (catSel) catSel.addEventListener("change", applyFilter);
    if (sevSel) sevSel.addEventListener("change", applyFilter);
    if (patchSel) patchSel.addEventListener("change", applyFilter);
    if (statusSel) statusSel.addEventListener("change", applyFilter);
  }

  function clearChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function initSubmitForm() {
    var form = document.getElementById("cookbook-submit-form");
    var resultBox = document.getElementById("submit-result");
    var submitBtn = document.getElementById("submit-btn");
    if (!form || !resultBox || !submitBtn) return;

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var lang = form.getAttribute("data-lang") || "zh";
      var busyLabel = form.getAttribute("data-submitting") || "Submitting...";
      var idleLabel = form.getAttribute("data-submit-label") || "Submit";
      submitBtn.disabled = true;
      submitBtn.textContent = busyLabel;

      var fd = new FormData(form);
      var payload = {};
      fd.forEach(function (val, key) {
        if (typeof val === "string") payload[key] = val;
      });

      fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (resp) {
          return resp.json().then(function (body) {
            return { ok: resp.ok, body: body };
          });
        })
        .then(function (res) {
          clearChildren(resultBox);
          resultBox.hidden = false;
          var body = res.body || {};
          if (res.ok && body.ok) {
            resultBox.className = "alert alert-ok";
            var p1 = document.createElement("p");
            p1.textContent =
              (lang === "en" ? "Submission ID: " : "投稿编号：") + (body.submissionId || "");
            resultBox.appendChild(p1);
            var p2 = document.createElement("p");
            p2.textContent = lang === "en" ? body.messageEn || "" : body.messageZh || "";
            resultBox.appendChild(p2);
            if (typeof body.issueUrl === "string" && /^https?:\\/\\//.test(body.issueUrl)) {
              var p3 = document.createElement("p");
              var link = document.createElement("a");
              link.href = body.issueUrl;
              link.target = "_blank";
              link.rel = "noopener noreferrer nofollow";
              link.textContent =
                (lang === "en" ? "Track issue: " : "查看审核进度：") + body.issueUrl;
              p3.appendChild(link);
              resultBox.appendChild(p3);
            }
            form.hidden = true;
          } else {
            resultBox.className = "alert alert-err";
            var errP = document.createElement("p");
            errP.textContent =
              lang === "en"
                ? body.messageEn || "Submission failed."
                : body.messageZh || "提交失败，请检查表单内容。";
            resultBox.appendChild(errP);
          }
        })
        .catch(function () {
          clearChildren(resultBox);
          resultBox.hidden = false;
          resultBox.className = "alert alert-err";
          var errP = document.createElement("p");
          errP.textContent =
            lang === "en"
              ? "Network error while submitting. Please retry."
              : "网络异常，提交失败，请稍后重试。";
          resultBox.appendChild(errP);
        })
        .finally(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = idleLabel;
        });
    });
  }

  initBrowseFilters();
  initSubmitForm();
})();
`;
