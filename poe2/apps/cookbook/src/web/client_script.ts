// SPDX-License-Identifier: GPL-3.0-only
/**
 * Self-hosted progressive-enhancement client script served at `/assets/app.js`.
 * Strictly zero external requests and zero `innerHTML` usage.
 */
export const CLIENT_APP_JS = `"use strict";
(function () {
  function clearChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function appendStatNum(parent, value) {
    var span = document.createElement("span");
    span.className = "stat-num";
    span.textContent = String(value);
    parent.appendChild(span);
  }

  function renderStatsLine(stats, shown, total, gateShown, lang) {
    clearChildren(stats);
    if (lang === "en") {
      if (shown < total) {
        stats.appendChild(document.createTextNode("Showing "));
        appendStatNum(stats, shown);
        stats.appendChild(document.createTextNode(" of "));
        appendStatNum(stats, total);
        stats.appendChild(document.createTextNode(" entries \u00B7 "));
        appendStatNum(stats, gateShown);
        stats.appendChild(document.createTextNode(" critical"));
      } else {
        stats.appendChild(document.createTextNode("Total "));
        appendStatNum(stats, total);
        stats.appendChild(document.createTextNode(" entries \u00B7 "));
        appendStatNum(stats, gateShown);
        stats.appendChild(document.createTextNode(" critical"));
      }
      return;
    }
    if (shown < total) {
      stats.appendChild(document.createTextNode("当前显示 "));
      appendStatNum(stats, shown);
      stats.appendChild(document.createTextNode(" / "));
      appendStatNum(stats, total);
      stats.appendChild(document.createTextNode(" 条 \u00B7 "));
      appendStatNum(stats, gateShown);
      stats.appendChild(document.createTextNode(" 条关键避坑"));
    } else {
      stats.appendChild(document.createTextNode("共 "));
      appendStatNum(stats, total);
      stats.appendChild(document.createTextNode(" 条 \u00B7 "));
      appendStatNum(stats, gateShown);
      stats.appendChild(document.createTextNode(" 条关键避坑"));
    }
  }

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
      var gateShown = 0;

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
        if (ok) {
          shown += 1;
          if (card.getAttribute("data-severity") === "gate") {
            gateShown += 1;
          }
        }
      }

      var totalAttr = Number(stats.getAttribute("data-total"));
      var total = Number.isFinite(totalAttr) && totalAttr > 0 ? totalAttr : cards.length;
      var lang = stats.getAttribute("data-lang") || "zh";
      stats.setAttribute("data-gate", String(gateShown));
      renderStatsLine(stats, shown, total, gateShown, lang);
      list.hidden = shown === 0;
      if (emptyBanner) emptyBanner.hidden = shown > 0;
    }

    if (qInput) qInput.addEventListener("input", applyFilter);
    if (catSel) catSel.addEventListener("change", applyFilter);
    if (sevSel) sevSel.addEventListener("change", applyFilter);
    if (patchSel) patchSel.addEventListener("change", applyFilter);
    if (statusSel) statusSel.addEventListener("change", applyFilter);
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
      var parsed;
      try {
        parsed = typeof rawPrefill === "string" ? JSON.parse(rawPrefill) : {};
      } catch (_prefillErr) {
        throw new Error("PREFILL_PARSE_ERROR");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("PREFILL_PARSE_ERROR");
      }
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
      try {
        triggers.all_of = JSON.parse(allOfRaw.trim());
      } catch (_allOfErr) {
        throw new Error("ALL_OF_PARSE_ERROR");
      }
    }

    var severityVal = fd.get("severity");
    var isGateSeverity = severityVal === "gate";
    var payload = { triggers: triggers };
    var skip = Object.create(null);
    skip.triggers_skills = true;
    skip.triggers_items = true;
    skip.triggers_passives = true;
    skip.triggers_all_of = true;

    fd.forEach(function (val, key) {
      if (skip[key] || typeof val !== "string") return;
      if (key === "gate_question_zh" && !isGateSeverity) return;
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

  function focusResultBox(resultBox) {
    resultBox.setAttribute("tabindex", "-1");
    resultBox.focus();
  }

  function initSubmitForm() {
    var form = document.getElementById("cookbook-submit-form");
    var resultBox = document.getElementById("submit-result");
    var submitBtn = document.getElementById("submit-btn");
    if (!form || !resultBox || !submitBtn) return;

    var severitySel = document.getElementById("severity");
    var gateInput = document.getElementById("gate_question_zh");
    var gateGroup = document.getElementById("gate-question-group");
    function syncGateRequired() {
      if (!severitySel || !gateInput) return;
      var isGate = severitySel.value === "gate";
      gateInput.required = isGate;
      if (gateGroup) {
        gateGroup.classList.toggle("is-optional-dim", !isGate);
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
      } catch (err) {
        clearChildren(resultBox);
        resultBox.hidden = false;
        resultBox.className = "alert alert-err";
        var parseP = document.createElement("p");
        var errCode = err && typeof err.message === "string" ? err.message : "";
        if (errCode === "PREFILL_PARSE_ERROR") {
          parseP.textContent =
            lang === "en"
              ? "Pre-filled submission payload could not be parsed. Please reload the link or use the blank form."
              : "预填投稿数据解析失败，请重新打开预填链接或改用空白表单。";
        } else {
          parseP.textContent =
            lang === "en"
              ? "Invalid JSON in triggers.all_of field."
              : "联动触发器 triggers.all_of 字段不是合法 JSON。";
        }
        resultBox.appendChild(parseP);
        focusResultBox(resultBox);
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
          var contentType = (resp.headers.get("content-type") || "").toLowerCase();
          return resp.text().then(function (rawText) {
            var parsedBody = null;
            if (contentType.indexOf("application/json") !== -1 || rawText.trim().charAt(0) === "{") {
              try {
                parsedBody = JSON.parse(rawText);
              } catch (_jsonErr) {
                parsedBody = null;
              }
            }
            return { ok: resp.ok, status: resp.status, body: parsedBody, nonJson: parsedBody === null };
          });
        })
        .then(function (res) {
          clearChildren(resultBox);
          resultBox.hidden = false;
          if (res.nonJson) {
            resultBox.className = "alert alert-err";
            var nonJsonP = document.createElement("p");
            nonJsonP.textContent =
              lang === "en"
                ? "Unexpected server response (HTTP " +
                  res.status +
                  "). Security challenge may have expired or service is temporarily unavailable; please reload and retry."
                : "服务器返回了非 JSON 响应（HTTP " +
                  res.status +
                  "），可能是安全校验过期或服务暂时不可用，请刷新页面后重试。";
            resultBox.appendChild(nonJsonP);
            focusResultBox(resultBox);
            return;
          }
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
            focusResultBox(resultBox);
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
            focusResultBox(resultBox);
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
          focusResultBox(resultBox);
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
