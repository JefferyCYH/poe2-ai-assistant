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

  function splitCsv(raw) {
    if (typeof raw !== "string") return [];
    return raw
      .split(/[\\r\\n,，]+/)
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }

  function buildJsonPayloadFromForm(form) {
    var mode = form.getAttribute("data-form-mode") || "manual";
    var fd = new FormData(form);
    if (mode === "prefill") {
      var rawPrefill = fd.get("_prefill_payload");
      var parsed = typeof rawPrefill === "string" ? JSON.parse(rawPrefill) : {};
      parsed._form_token = typeof fd.get("_form_token") === "string" ? fd.get("_form_token") : "";
      parsed.website_url = typeof fd.get("website_url") === "string" ? fd.get("website_url") : "";
      parsed.lang = typeof fd.get("lang") === "string" ? fd.get("lang") : "zh";
      return parsed;
    }

    var triggers = {};
    var skills = splitCsv(fd.get("triggers_skills"));
    var items = splitCsv(fd.get("triggers_items"));
    var passives = splitCsv(fd.get("triggers_passives"));
    if (skills.length > 0) triggers.skills = skills;
    if (items.length > 0) triggers.items = items;
    if (passives.length > 0) triggers.passives = passives;
    var allOfRaw = fd.get("triggers_all_of");
    if (typeof allOfRaw === "string" && allOfRaw.trim().length > 0) {
      triggers.all_of = JSON.parse(allOfRaw.trim());
    }

    var payload = { triggers: triggers };
    var skip = {
      triggers_skills: true,
      triggers_items: true,
      triggers_passives: true,
      triggers_all_of: true,
    };
    fd.forEach(function (val, key) {
      if (skip[key] || typeof val !== "string") return;
      if (
        (key === "entity_name_en" ||
          key === "entity_name_zh" ||
          key === "gate_question_zh" ||
          key === "summary_en" ||
          key === "evidence_url" ||
          key === "contributor") &&
        val.trim().length === 0
      ) {
        return;
      }
      payload[key] = val;
    });
    return payload;
  }

  function initSubmitForm() {
    var form = document.getElementById("cookbook-submit-form");
    var resultBox = document.getElementById("submit-result");
    var submitBtn = document.getElementById("submit-btn");
    if (!form || !resultBox || !submitBtn) return;

    var severitySel = document.getElementById("severity");
    var gateInput = document.getElementById("gate_question_zh");
    function syncGateRequired() {
      if (!severitySel || !gateInput) return;
      var isGate = severitySel.value === "gate";
      gateInput.required = isGate;
      if (!isGate) {
        gateInput.value = "";
      }
    }
    if (severitySel && gateInput) {
      syncGateRequired();
      severitySel.addEventListener("change", syncGateRequired);
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var lang = form.getAttribute("data-lang") || "zh";
      var busyLabel = form.getAttribute("data-submitting") || "Submitting...";
      var idleLabel = form.getAttribute("data-submit-label") || "Submit";
      var payload;
      try {
        payload = buildJsonPayloadFromForm(form);
      } catch (_err) {
        clearChildren(resultBox);
        resultBox.hidden = false;
        resultBox.className = "alert alert-err";
        var parseP = document.createElement("p");
        parseP.textContent =
          lang === "en"
            ? "Invalid JSON in triggers.all_of field."
            : "联动触发器 triggers.all_of 字段不是合法 JSON。";
        resultBox.appendChild(parseP);
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = busyLabel;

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
              (lang === "en" ? "Submission ID: " : "投稿编号：") +
              (body.submissionId || body.id || "");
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
                ? body.messageEn || body.error || "Submission failed."
                : body.messageZh || body.error || "提交失败，请检查表单内容。";
            resultBox.appendChild(errP);

            var list = document.createElement("ul");
            list.className = "field-error-list";
            var count = 0;
            if (Array.isArray(body.formErrors)) {
              for (var i = 0; i < body.formErrors.length; i += 1) {
                var li = document.createElement("li");
                li.textContent = String(body.formErrors[i]);
                list.appendChild(li);
                count += 1;
              }
            }
            if (body.fieldErrors && typeof body.fieldErrors === "object") {
              var keys = Object.keys(body.fieldErrors);
              for (var k = 0; k < keys.length; k += 1) {
                var field = keys[k];
                var msgs = body.fieldErrors[field];
                if (!Array.isArray(msgs)) continue;
                for (var m = 0; m < msgs.length; m += 1) {
                  var fli = document.createElement("li");
                  fli.textContent = field + ": " + String(msgs[m]);
                  list.appendChild(fli);
                  count += 1;
                }
              }
            }
            if (count > 0) {
              resultBox.appendChild(list);
            }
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
