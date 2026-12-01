// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Browser-scriptet i app-visningerne (#1357). Ren ES5-agtig JavaScript uden
 * afhængigheder, så HTML-ressourcen er én selvstændig fil uden netværkskald.
 * Det taler SEP-1865's postMessage-JSON-RPC med værten:
 *
 * - `ui/initialize` → `ui/notifications/initialized` (tema, sprog fra værten)
 * - værten sender `ui/notifications/tool-result` med værktøjets resultat
 * - `tools/call` går via værten til MCP-serveren, så alle skrivninger rammer
 *   de samme værktøjer og scope-tjek som modellens kald
 * - `ui/open-link`, `ui/message` og `ui/notifications/size-changed`
 *
 * Al data sættes med textContent, aldrig som HTML. Scriptet må ikke indeholde
 * backticks eller dollar-krølleparentes, da det bor i en template-streng.
 */
export const VIEW_SCRIPT = `(function () {
  "use strict";
  var CFG = JSON.parse(document.getElementById("mcp-app-config").textContent);
  var root = document.getElementById("app");
  var locale = "en";
  var M = CFG.messages.en;
  var nextId = 1;
  var pending = {};
  var state = { data: null, editing: null, notice: null, busy: false };

  function pickLocale(tag) {
    if (!tag) return null;
    var lower = String(tag).toLowerCase();
    for (var i = 0; i < CFG.locales.length; i++) {
      if (CFG.locales[i].toLowerCase() === lower) return CFG.locales[i];
    }
    var base = lower.split("-")[0];
    if (base === "zh") return CFG.messages["zh-Hans"] ? "zh-Hans" : null;
    for (var j = 0; j < CFG.locales.length; j++) {
      if (CFG.locales[j].toLowerCase() === base) return CFG.locales[j];
    }
    return null;
  }

  function setLocale(tag) {
    var l = pickLocale(tag);
    if (l && CFG.messages[l]) {
      locale = l;
      M = CFG.messages[l];
      document.documentElement.lang = l;
    }
  }

  function t(path, vals) {
    var parts = path.split(".");
    var v = M;
    for (var i = 0; i < parts.length && v != null; i++) v = v[parts[i]];
    if (typeof v !== "string") v = path;
    return v.replace(/\\{(\\w+)\\}/g, function (all, key) {
      return vals && vals[key] != null ? String(vals[key]) : all;
    });
  }

  function intlLocale() {
    return CFG.intl[locale] || "en-GB";
  }
  function fmtHours(n) {
    return new Intl.NumberFormat(intlLocale(), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n || 0);
  }
  function fmtDate(dateStr, opts) {
    var d = new Date(dateStr + "T00:00:00Z");
    var o = { timeZone: "UTC" };
    for (var k in opts) o[k] = opts[k];
    return new Intl.DateTimeFormat(intlLocale(), o).format(d);
  }

  function send(msg) {
    window.parent.postMessage(msg, "*");
  }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      send({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    });
  }
  function notify(method, params) {
    send({ jsonrpc: "2.0", method: method, params: params || {} });
  }

  function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.locale) setLocale(ctx.locale);
    if (ctx.theme === "dark" || ctx.theme === "light") {
      document.documentElement.setAttribute("data-theme", ctx.theme);
    }
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && vars["--font-sans"]) {
      document.documentElement.style.setProperty("--app-font", vars["--font-sans"]);
    }
  }

  function resultData(result) {
    if (!result) return null;
    if (result.structuredContent) return result.structuredContent;
    var c = result.content && result.content[0];
    if (c && c.type === "text") {
      try {
        return JSON.parse(c.text);
      } catch (e) {
        return null;
      }
    }
    return null;
  }
  function resultError(result) {
    if (!result || !result.isError) return null;
    var c = result.content && result.content[0];
    return (c && c.text) || "error";
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(label, cls, onClick, disabled) {
    var b = el("button", cls, label);
    b.type = "button";
    if (disabled) b.disabled = true;
    b.addEventListener("click", onClick);
    return b;
  }

  function openLink(url) {
    if (!url) return;
    request("ui/open-link", { url: url }).catch(function () {
      window.open(url, "_blank", "noopener");
    });
  }

  function callTool(name, args) {
    return request("tools/call", { name: name, arguments: args }).then(
      function (result) {
        var err = resultError(result);
        if (err) throw new Error(err);
        return result;
      },
    );
  }

  function setNotice(kind, text) {
    state.notice = text ? { kind: kind, text: text } : null;
  }

  // ---------- Ugeseddel ----------

  function loadWeek(week) {
    state.busy = true;
    render();
    callTool(CFG.tool, { week: week })
      .then(function (result) {
        state.data = resultData(result);
        state.editing = null;
        setNotice(null, null);
      })
      .catch(function (e) {
        setNotice("error", t("common.error", { message: e.message }));
      })
      .then(function () {
        state.busy = false;
        render();
      });
  }

  function saveEntry(entry, hoursInput, descInput) {
    var hours = Number(String(hoursInput.value).replace(",", "."));
    if (!(hours > 0)) {
      setNotice("error", t("timesheet.invalidHours"));
      render();
      return;
    }
    // Kun ændrede felter sendes, så en ren tekstrettelse ikke skriver en
    // forældet timeværdi tilbage (update_time_entry bevarer udeladte felter).
    var args = { id: entry.id };
    var rounded = Math.round(hours * 100) / 100;
    if (rounded !== entry.hours) args.hours = rounded;
    if (descInput.value !== entry.description) args.description = descInput.value;
    if (args.hours == null && args.description == null) {
      state.editing = null;
      setNotice(null, null);
      render();
      return;
    }
    state.busy = true;
    setNotice("info", t("timesheet.saving"));
    render();
    callTool("update_time_entry", args)
      .then(function () {
        request("ui/update-model-context", {
          content: [
            {
              type: "text",
              text:
                "The user edited time entry " + entry.id + " in the timesheet view:" +
                (args.hours != null ? " hours " + args.hours : "") +
                (args.description != null ? ' description "' + args.description + '"' : "") + ".",
            },
          ],
        }).catch(function () {});
        return callTool(CFG.tool, { week: state.data.weekStart });
      })
      .then(function (result) {
        state.data = resultData(result) || state.data;
        state.editing = null;
        setNotice("ok", t("timesheet.saved"));
      })
      .catch(function (e) {
        setNotice("error", t("common.error", { message: e.message }));
      })
      .then(function () {
        state.busy = false;
        render();
      });
  }

  function renderEntry(entry) {
    var row = el("li", "entry");
    if (state.editing === entry.id) {
      var form = el("form", "edit");
      var hl = el("label", "field");
      hl.appendChild(el("span", null, t("timesheet.hoursLabel")));
      var hours = el("input");
      hours.type = "number";
      // Intet trin: med step 0,25 fra min 0,01 afviste browseren fx 1,50 og
      // 1,25, og et trin på 0,01 giver flydende-komma-afvisninger i nogle
      // motorer. Serveren afrunder alligevel til hele hundrededele.
      hours.step = "any";
      hours.min = "0.01";
      hours.value = String(entry.hours);
      hl.appendChild(hours);
      var dl = el("label", "field grow");
      dl.appendChild(el("span", null, t("timesheet.descriptionLabel")));
      var desc = el("input");
      desc.type = "text";
      desc.value = entry.description;
      dl.appendChild(desc);
      form.appendChild(hl);
      form.appendChild(dl);
      var actions = el("div", "actions");
      var save = el("button", "primary", t("timesheet.save"));
      save.type = "submit";
      save.disabled = state.busy;
      actions.appendChild(save);
      actions.appendChild(
        button(t("timesheet.cancel"), "ghost", function () {
          state.editing = null;
          setNotice(null, null);
          render();
        }),
      );
      form.appendChild(actions);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        saveEntry(entry, hours, desc);
      });
      row.appendChild(form);
      return row;
    }
    var main = el("div", "entry-main");
    main.appendChild(el("span", "entry-desc", entry.description || "-"));
    var who = [entry.clientName, entry.projectName].filter(Boolean).join(" / ");
    main.appendChild(el("span", "muted", who || t("timesheet.internal")));
    row.appendChild(main);
    var side = el("div", "entry-side");
    if (entry.isBilled) side.appendChild(el("span", "tag", t("timesheet.billed")));
    side.appendChild(el("span", "num", t("common.hours", { hours: fmtHours(entry.hours) })));
    var edit = button(
      t("timesheet.edit"),
      "ghost small",
      function () {
        state.editing = entry.id;
        setNotice(null, null);
        render();
      },
      entry.isBilled || state.busy || !CFG.canCall,
    );
    if (entry.isBilled) edit.title = t("timesheet.billedLocked");
    side.appendChild(edit);
    row.appendChild(side);
    return row;
  }

  function renderTimesheet(d) {
    var head = el("header", "head");
    var titles = el("div");
    titles.appendChild(el("h1", null, t("timesheet.title", { week: d.isoWeek, year: d.isoYear })));
    titles.appendChild(
      el("p", "muted", t("timesheet.range", {
        start: fmtDate(d.weekStart, { day: "numeric", month: "short" }),
        end: fmtDate(d.weekEnd, { day: "numeric", month: "short", year: "numeric" }),
      })),
    );
    head.appendChild(titles);
    var nav = el("div", "nav");
    nav.appendChild(button("\\u2039", "ghost", function () { loadWeek(d.previousWeek); }, state.busy || !CFG.canCall));
    nav.lastChild.setAttribute("aria-label", t("timesheet.previous"));
    nav.lastChild.title = t("timesheet.previous");
    nav.appendChild(button("\\u203A", "ghost", function () { loadWeek(d.nextWeek); }, state.busy || !CFG.canCall));
    nav.lastChild.setAttribute("aria-label", t("timesheet.next"));
    nav.lastChild.title = t("timesheet.next");
    head.appendChild(nav);
    root.appendChild(head);

    var stats = el("dl", "stats");
    [
      [t("timesheet.total"), t("common.hours", { hours: fmtHours(d.totalHours) })],
      [t("timesheet.billable"), t("common.hours", { hours: fmtHours(d.billableHours) })],
      [t("timesheet.entries"), String(d.entryCount)],
    ].forEach(function (pair) {
      var s = el("div");
      s.appendChild(el("dt", null, pair[0]));
      s.appendChild(el("dd", "num", pair[1]));
      stats.appendChild(s);
    });
    root.appendChild(stats);

    var days = el("ol", "days");
    d.days.forEach(function (day) {
      var li = el("li", "day" + (day.entries.length ? "" : " empty"));
      var dh = el("div", "day-head");
      dh.appendChild(el("span", "day-name", fmtDate(day.date, { weekday: "long", day: "numeric", month: "short" })));
      dh.appendChild(el("span", "num", t("common.hours", { hours: fmtHours(day.hours) })));
      li.appendChild(dh);
      if (day.entries.length) {
        var ul = el("ul", "entries");
        day.entries.forEach(function (e) { ul.appendChild(renderEntry(e)); });
        li.appendChild(ul);
      }
      days.appendChild(li);
    });
    root.appendChild(days);
    if (d.entryCount === 0) root.appendChild(el("p", "muted center", t("timesheet.empty")));
    if (d.truncated) root.appendChild(el("p", "notice info", t("timesheet.truncated")));
  }

  // ---------- Klippekort ----------

  function askForInvoice(card) {
    request("ui/message", {
      role: "user",
      content: [
        { type: "text", text: t("klippekort.draftInvoiceMessage", { client: card.clientName || card.name }) },
      ],
    })
      .then(function () { setNotice("ok", t("klippekort.requested")); })
      .catch(function (e) { setNotice("error", t("common.error", { message: e.message })); })
      .then(render);
  }

  function renderKlippekort(d) {
    var head = el("header", "head");
    var titles = el("div");
    titles.appendChild(el("h1", null, t("klippekort.title")));
    if (d.attentionCount) {
      titles.appendChild(el("p", "muted", t("klippekort.attention", { count: d.attentionCount })));
    }
    head.appendChild(titles);
    root.appendChild(head);
    if (!d.cards.length) {
      root.appendChild(el("p", "muted center", t("klippekort.empty")));
      return;
    }
    var list = el("ul", "cards");
    d.cards.forEach(function (c) {
      var li = el("li", "card level-" + c.level + (c.isExpired ? " expired" : ""));
      var top = el("div", "card-top");
      var names = el("div");
      names.appendChild(el("span", "card-client", c.clientName || c.name));
      if (c.clientName) names.appendChild(el("span", "muted", c.name));
      top.appendChild(names);
      var levelKey = c.level === "critical" ? "levelCritical" : c.level === "low" ? "levelLow" : "levelOk";
      top.appendChild(el("span", "tag level", c.isExpired ? t("klippekort.expired") : t("klippekort." + levelKey)));
      li.appendChild(top);
      var gauge = el("div", "gauge");
      gauge.setAttribute("role", "meter");
      gauge.setAttribute("aria-valuemin", "0");
      gauge.setAttribute("aria-valuemax", "100");
      gauge.setAttribute("aria-valuenow", String(c.percentRemaining));
      gauge.setAttribute("aria-label", t("klippekort.percent", { percent: c.percentRemaining }));
      var fill = el("div", "gauge-fill");
      fill.style.width = c.percentRemaining + "%";
      gauge.appendChild(fill);
      li.appendChild(gauge);
      var facts = el("div", "card-facts");
      facts.appendChild(el("span", "num", t("klippekort.remaining", { remaining: fmtHours(c.remainingHours), total: fmtHours(c.totalHours) })));
      if (c.expiryDate) {
        facts.appendChild(el("span", "muted", c.isExpired ? t("klippekort.expired") : t("klippekort.expires", { date: fmtDate(c.expiryDate, { day: "numeric", month: "short", year: "numeric" }) })));
      }
      li.appendChild(facts);
      var actions = el("div", "actions");
      if (c.clientId) {
        actions.appendChild(button(t("klippekort.draftInvoice"), "primary small", function () { askForInvoice(c); }));
      }
      actions.appendChild(button(t("klippekort.topUp", { brand: CFG.brandName }), "ghost small", function () { openLink(c.appLink); }));
      li.appendChild(actions);
      list.appendChild(li);
    });
    root.appendChild(list);
    root.appendChild(el("p", "muted small-print", t("klippekort.threshold", { percent: d.lowThresholdPercent })));
  }

  // ---------- Fælles ----------

  function render() {
    root.textContent = "";
    root.setAttribute("aria-busy", state.busy ? "true" : "false");
    var d = state.data;
    if (!d) {
      root.appendChild(el("p", "muted center", state.notice ? state.notice.text : t("common.waiting")));
      return;
    }
    if (CFG.view === "timesheet") renderTimesheet(d);
    else renderKlippekort(d);
    if (state.notice) {
      var n = el("p", "notice " + state.notice.kind, state.notice.text);
      n.setAttribute("role", state.notice.kind === "error" ? "alert" : "status");
      root.appendChild(n);
    }
    if (d.appLink) {
      var foot = el("footer", "foot");
      foot.appendChild(button(t("common.openInApp", { brand: CFG.brandName }), "link", function () { openLink(d.appLink); }));
      root.appendChild(foot);
    }
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var m = ev.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (!m.method && m.id != null) {
      var p = pending[m.id];
      if (!p) return;
      delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message || "error"));
      else p.resolve(m.result);
      return;
    }
    if (m.method === "ui/notifications/tool-result") {
      var err = resultError(m.params);
      state.data = err ? null : resultData(m.params);
      setNotice(err ? "error" : null, err);
      render();
    } else if (m.method === "ui/notifications/host-context-changed") {
      applyContext(m.params);
      render();
    } else if (m.id != null && (m.method === "ui/resource-teardown" || m.method === "ping")) {
      send({ jsonrpc: "2.0", id: m.id, result: {} });
    }
  });

  function reportSize() {
    notify("ui/notifications/size-changed", {
      width: Math.ceil(document.documentElement.scrollWidth),
      height: Math.ceil(document.documentElement.scrollHeight),
    });
  }
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(reportSize).observe(document.documentElement);
  }

  setLocale(navigator.language);
  render();
  request("ui/initialize", {
    protocolVersion: CFG.protocolVersion,
    appInfo: { name: CFG.appName, version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] },
  })
    .then(function (res) {
      applyContext(res && res.hostContext);
      // Uden serverTools videresender værten ikke tools/call: skjul redigering
      // og ugeskift, så knapperne ikke fejler. Tekst og visning virker stadig.
      var caps = res && res.hostCapabilities;
      if (caps && !caps.serverTools) CFG.canCall = false;
      notify("ui/notifications/initialized", {});
      render();
    })
    .catch(function () {
      render();
    });
})();
`;
