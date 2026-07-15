(() => {
  "use strict";

  const APP_VERSION = 2;
  const DB_NAME = "text-report-generator";
  const DB_STORE = "state";
  const DB_KEY = "app";
  const FALLBACK_KEY = "textReportGeneratorState";
  const SYSTEM_DATETIME_ID = "datetime";
  const INHERIT_DEFAULT = "__inherit__";
  const EMPTY_DEFAULT = "__empty__";

  const clone = value => typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));

  const DEFAULT_STATE = {
    version: APP_VERSION,
    fields: [
      {
        id: SYSTEM_DATETIME_ID,
        name: "Дата/час події",
        type: "datetime",
        system: true,
        globalDefault: null
      },
      {
        id: "object",
        name: "Об’єкт",
        type: "select",
        system: false,
        values: [
          { id: "object-1", label: "Склад №1" },
          { id: "object-2", label: "Склад №2" },
          { id: "object-3", label: "Склад №3" }
        ],
        globalDefault: "object-1"
      },
      {
        id: "status",
        name: "Статус",
        type: "select",
        system: false,
        values: [
          { id: "status-done", label: "Виконано" },
          { id: "status-not-done", label: "Не виконано" }
        ],
        globalDefault: "status-done"
      },
      {
        id: "performer",
        name: "Виконавець",
        type: "select",
        system: false,
        values: [{ id: "performer-1", label: "Antonio" }],
        globalDefault: "performer-1"
      },
      {
        id: "counter",
        name: "Лічильник",
        type: "number",
        system: false,
        values: [],
        globalDefault: "",
        step: 1
      },
      {
        id: "comment",
        name: "Коментар",
        type: "text",
        system: false,
        values: [],
        globalDefault: ""
      }
    ],
    templates: [
      {
        id: "template-default",
        name: "Основний звіт",
        fields: [
          { fieldId: SYSTEM_DATETIME_ID, required: true, defaultValue: null, keepOnReset: false },
          { fieldId: "object", required: true, defaultValue: null, keepOnReset: false },
          { fieldId: "status", required: true, defaultValue: null, keepOnReset: false },
          { fieldId: "performer", required: true, defaultValue: null, keepOnReset: true },
          { fieldId: "comment", required: false, defaultValue: null, keepOnReset: false }
        ]
      }
    ],
    settings: {
      theme: "system",
      autoCopy: false,
      resetAfterShare: false,
      quickButtons: true
    },
    recent: {},
    history: [],
    lastTemplateId: "template-default"
  };

  const storage = {
    db: null,

    async open() {
      if (!("indexedDB" in window)) return null;

      return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);

        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(DB_STORE)) {
            request.result.createObjectStore(DB_STORE);
          }
        };

        request.onsuccess = () => {
          this.db = request.result;
          resolve(this.db);
        };

        request.onerror = () => reject(request.error);
      });
    },

    async load() {
      try {
        if (!this.db) await this.open();
        if (!this.db) throw new Error("IndexedDB недоступна");

        return await new Promise((resolve, reject) => {
          const request = this.db
            .transaction(DB_STORE, "readonly")
            .objectStore(DB_STORE)
            .get(DB_KEY);

          request.onsuccess = () => resolve(request.result || null);
          request.onerror = () => reject(request.error);
        });
      } catch (error) {
        console.warn("IndexedDB fallback:", error);
        try {
          const raw = localStorage.getItem(FALLBACK_KEY);
          return raw ? JSON.parse(raw) : null;
        } catch (fallbackError) {
          console.warn("LocalStorage недоступний:", fallbackError);
          return null;
        }
      }
    },

    async save(value) {
      try {
        if (!this.db) await this.open();
        if (!this.db) throw new Error("IndexedDB недоступна");

        await new Promise((resolve, reject) => {
          const transaction = this.db.transaction(DB_STORE, "readwrite");
          transaction.objectStore(DB_STORE).put(value, DB_KEY);
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
        });
      } catch (error) {
        console.warn("IndexedDB fallback:", error);
        try {
          localStorage.setItem(FALLBACK_KEY, JSON.stringify(value));
        } catch (fallbackError) {
          console.warn("LocalStorage недоступний:", fallbackError);
        }
      }
    }
  };

  let state = clone(DEFAULT_STATE);
  let currentTemplateId = null;
  let draftValues = {};
  let reportText = "";
  let fieldEditorDraft = null;
  let templateEditorDraft = null;
  let deferredInstallPrompt = null;
  let saveTimer = null;
  let toastTimer = null;

  const el = {};

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    cacheElements();
    bindEvents();

    state = normalizeState(await storage.load() || clone(DEFAULT_STATE));
    currentTemplateId = getTemplate(state.lastTemplateId)?.id || state.templates[0]?.id || null;

    applyTheme();
    resetDraft(false);
    renderAll();
    registerServiceWorker();
  }

  function cacheElements() {
    [
      "headerSubtitle", "installButton", "templateSelect", "reportForm", "generateButton",
      "newReportButton", "reportOutput", "copyButton", "shareButton", "fieldsList",
      "addFieldButton", "templatesList", "addTemplateButton", "historyList",
      "clearHistoryButton", "themeSelect", "autoCopyCheckbox", "resetAfterShareCheckbox",
      "quickButtonsCheckbox", "exportButton", "importInput", "installSettingsButton",
      "resetAppButton", "fieldDialog", "fieldDialogTitle", "fieldIdInput",
      "fieldNameInput", "fieldTypeSelect", "fieldTextDefaultBlock", "fieldTextDefaultInput",
      "fieldNumberBlock", "fieldNumberDefaultInput", "fieldNumberStepInput",
      "fieldValuesBlock", "addFieldValueButton", "fieldValuesEditor", "fieldSelectDefault",
      "saveFieldButton", "templateDialog", "templateDialogTitle", "templateIdInput",
      "templateNameInput", "templateFieldsEditor", "templateAddFieldSelect",
      "templateAddFieldButton", "saveTemplateButton", "toast"
    ].forEach(id => el[id] = document.getElementById(id));

    el.views = [...document.querySelectorAll(".view")];
    el.navButtons = [...document.querySelectorAll(".nav-button")];
  }

  function bindEvents() {
    el.navButtons.forEach(button => {
      button.addEventListener("click", () => showView(button.dataset.view));
    });

    el.templateSelect.addEventListener("change", () => {
      currentTemplateId = el.templateSelect.value;
      state.lastTemplateId = currentTemplateId;
      resetDraft(false);
      renderReportView();
      scheduleSave();
    });

    el.generateButton.addEventListener("click", generateReport);
    el.newReportButton.addEventListener("click", () => {
      resetDraft(true);
      renderReportView();
      toast("Створено новий звіт");
    });

    el.copyButton.addEventListener("click", () => copyCurrentReport(true));
    el.shareButton.addEventListener("click", shareCurrentReport);

    el.addFieldButton.addEventListener("click", () => openFieldDialog());
    el.addTemplateButton.addEventListener("click", () => openTemplateDialog());
    el.clearHistoryButton.addEventListener("click", clearHistory);

    el.fieldTypeSelect.addEventListener("change", handleFieldTypeChange);
    el.fieldSelectDefault.addEventListener("change", () => {
      if (fieldEditorDraft) fieldEditorDraft.globalDefault = el.fieldSelectDefault.value || null;
    });
    el.addFieldValueButton.addEventListener("click", () => {
      fieldEditorDraft.values.push({ id: uid("value"), label: "" });
      renderFieldEditor();
    });
    el.saveFieldButton.addEventListener("click", saveFieldFromDialog);

    el.templateAddFieldButton.addEventListener("click", addFieldToTemplateEditor);
    el.saveTemplateButton.addEventListener("click", saveTemplateFromDialog);

    el.themeSelect.addEventListener("change", () => {
      state.settings.theme = el.themeSelect.value;
      applyTheme();
      scheduleSave();
    });

    el.autoCopyCheckbox.addEventListener("change", () => {
      state.settings.autoCopy = el.autoCopyCheckbox.checked;
      scheduleSave();
    });

    el.resetAfterShareCheckbox.addEventListener("change", () => {
      state.settings.resetAfterShare = el.resetAfterShareCheckbox.checked;
      scheduleSave();
    });

    el.quickButtonsCheckbox.addEventListener("change", () => {
      state.settings.quickButtons = el.quickButtonsCheckbox.checked;
      renderReportView();
      scheduleSave();
    });

    el.exportButton.addEventListener("click", exportBackup);
    el.importInput.addEventListener("change", importBackup);
    el.resetAppButton.addEventListener("click", resetApplication);
    el.installButton.addEventListener("click", installApp);
    el.installSettingsButton.addEventListener("click", installApp);

    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      el.installButton.classList.remove("hidden");
      el.installSettingsButton.classList.remove("hidden");
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      el.installButton.classList.add("hidden");
      el.installSettingsButton.classList.add("hidden");
      toast("Застосунок встановлено");
    });
  }

  function handleFieldTypeChange() {
    if (!fieldEditorDraft) return;

    const nextType = el.fieldTypeSelect.value;
    if (fieldEditorDraft.type !== nextType) {
      fieldEditorDraft.type = nextType;
      fieldEditorDraft.globalDefault = nextType === "select" ? null : "";

      if (nextType === "select" && (!Array.isArray(fieldEditorDraft.values) || !fieldEditorDraft.values.length)) {
        fieldEditorDraft.values = [{ id: uid("value"), label: "" }];
      }

      if (nextType === "number") {
        fieldEditorDraft.step = normalizePositiveStep(fieldEditorDraft.step);
      }
    }

    renderFieldEditor();
  }

  function normalizeState(input) {
    const value = input && typeof input === "object" ? clone(input) : clone(DEFAULT_STATE);

    value.version = APP_VERSION;
    value.fields = Array.isArray(value.fields) ? value.fields : clone(DEFAULT_STATE.fields);
    value.templates = Array.isArray(value.templates) ? value.templates : clone(DEFAULT_STATE.templates);
    value.settings = { ...DEFAULT_STATE.settings, ...(value.settings || {}) };
    value.recent = value.recent && typeof value.recent === "object" ? value.recent : {};
    value.history = Array.isArray(value.history) ? value.history.slice(0, 200) : [];

    value.fields = value.fields
      .filter(field => field && typeof field === "object")
      .map((field, index) => normalizeField(field, index));

    let datetimeField = value.fields.find(field => field.id === SYSTEM_DATETIME_ID);
    if (!datetimeField) {
      datetimeField = clone(DEFAULT_STATE.fields[0]);
      value.fields.unshift(datetimeField);
    } else {
      datetimeField.type = "datetime";
      datetimeField.system = true;
      value.fields = [datetimeField, ...value.fields.filter(field => field.id !== SYSTEM_DATETIME_ID)];
    }

    const fieldMap = new Map(value.fields.map(field => [field.id, field]));

    value.templates = value.templates
      .filter(template => template && typeof template === "object")
      .map((template, index) => normalizeTemplate(template, index, fieldMap));

    if (!value.templates.length) {
      value.templates = clone(DEFAULT_STATE.templates);
    }

    value.lastTemplateId = value.templates.some(template => template.id === value.lastTemplateId)
      ? value.lastTemplateId
      : value.templates[0].id;

    return value;
  }

  function normalizeField(field, index) {
    const normalized = {
      ...field,
      id: String(field.id || uid("field")),
      name: String(field.name || `Поле ${index + 1}`),
      system: !!field.system
    };

    if (!["datetime", "select", "text", "number"].includes(normalized.type)) {
      normalized.type = "text";
    }

    if (normalized.id === SYSTEM_DATETIME_ID) {
      normalized.type = "datetime";
      normalized.system = true;
      normalized.globalDefault = null;
      normalized.values = [];
      return normalized;
    }

    normalized.system = false;

    if (normalized.type === "select") {
      normalized.values = Array.isArray(normalized.values)
        ? normalized.values
          .filter(item => item && typeof item === "object")
          .map(item => ({ id: String(item.id || uid("value")), label: String(item.label ?? "") }))
        : [];

      const validDefault = normalized.values.some(item => item.id === normalized.globalDefault);
      normalized.globalDefault = validDefault ? normalized.globalDefault : null;
    } else if (normalized.type === "number") {
      normalized.values = [];
      normalized.globalDefault = normalizeOptionalNumberString(normalized.globalDefault);
      normalized.step = normalizePositiveStep(normalized.step);
    } else {
      normalized.values = [];
      normalized.globalDefault = String(normalized.globalDefault ?? "");
      delete normalized.step;
    }

    return normalized;
  }

  function normalizeTemplate(template, index, fieldMap) {
    const normalized = {
      ...template,
      id: String(template.id || uid("template")),
      name: String(template.name || `Шаблон ${index + 1}`),
      fields: Array.isArray(template.fields) ? template.fields : []
    };

    normalized.fields = normalized.fields
      .filter(item => item && fieldMap.has(item.fieldId))
      .map(item => {
        const field = fieldMap.get(item.fieldId);
        let defaultValue = Object.prototype.hasOwnProperty.call(item, "defaultValue")
          ? item.defaultValue
          : null;

        if (field.type === "select") {
          if (defaultValue !== null && defaultValue !== "" && !field.values.some(value => value.id === defaultValue)) {
            defaultValue = null;
          }
        } else if (field.type === "number") {
          defaultValue = defaultValue === null ? null : normalizeOptionalNumberString(defaultValue);
        } else if (field.type === "text") {
          defaultValue = defaultValue === null ? null : String(defaultValue ?? "");
        } else {
          defaultValue = null;
        }

        return {
          fieldId: field.id,
          required: field.system ? true : !!item.required,
          defaultValue,
          keepOnReset: field.system ? false : !!item.keepOnReset
        };
      });

    if (!normalized.fields.some(item => item.fieldId === SYSTEM_DATETIME_ID)) {
      normalized.fields.unshift({
        fieldId: SYSTEM_DATETIME_ID,
        required: true,
        defaultValue: null,
        keepOnReset: false
      });
    } else {
      const datetimeItem = normalized.fields.find(item => item.fieldId === SYSTEM_DATETIME_ID);
      datetimeItem.required = true;
      datetimeItem.keepOnReset = false;
      normalized.fields = [datetimeItem, ...normalized.fields.filter(item => item.fieldId !== SYSTEM_DATETIME_ID)];
    }

    return normalized;
  }

  function renderAll() {
    renderReportView();
    renderFieldsView();
    renderTemplatesView();
    renderHistoryView();
    renderSettingsView();
  }

  function showView(viewName) {
    el.views.forEach(view => view.classList.toggle("active", view.id === `view-${viewName}`));
    el.navButtons.forEach(button => button.classList.toggle("active", button.dataset.view === viewName));

    el.headerSubtitle.textContent = {
      report: "Створення звіту",
      fields: "Глобальні поля та порядок",
      templates: "Шаблони",
      history: "Історія",
      settings: "Налаштування"
    }[viewName] || "";

    if (viewName === "fields") renderFieldsView();
    if (viewName === "templates") renderTemplatesView();
    if (viewName === "history") renderHistoryView();
  }

  function renderReportView() {
    el.templateSelect.innerHTML = state.templates.map(template =>
      `<option value="${escapeHtml(template.id)}"${template.id === currentTemplateId ? " selected" : ""}>${escapeHtml(template.name)}</option>`
    ).join("");

    const template = getTemplate(currentTemplateId);
    el.reportForm.innerHTML = "";

    if (!template) {
      el.reportForm.innerHTML = '<div class="card empty-state">Створіть хоча б один шаблон.</div>';
      return;
    }

    template.fields.forEach(templateField => {
      const field = getField(templateField.fieldId);
      if (!field) return;

      const card = document.createElement("div");
      card.className = "card field-card";
      card.dataset.fieldId = field.id;

      const label = document.createElement("label");
      label.className = "field-label";
      label.innerHTML = `${escapeHtml(field.name)}${templateField.required ? ' <span class="required-mark">*</span>' : ""}`;
      card.appendChild(label);

      if (!field.system) addLongPress(card, () => openFieldDialog(field.id));

      if (field.type === "datetime") {
        card.appendChild(createDateTimeControl(field));
      } else if (field.type === "text") {
        card.appendChild(createTextControl(field));
      } else if (field.type === "number") {
        card.appendChild(createNumberControl(field, templateField));
      } else if (field.type === "select") {
        card.appendChild(createSelectControl(field, templateField));
      }

      el.reportForm.appendChild(card);
    });

    el.reportOutput.value = reportText;
  }

  function createDateTimeControl(field) {
    const input = document.createElement("input");
    input.type = "datetime-local";
    input.className = "control";
    input.value = draftValues[field.id] || nowLocalInput();
    input.addEventListener("change", () => draftValues[field.id] = input.value);
    return input;
  }

  function createTextControl(field) {
    const textarea = document.createElement("textarea");
    textarea.className = "control";
    textarea.rows = 4;
    textarea.value = draftValues[field.id] ?? "";
    textarea.placeholder = "Введіть текст";
    textarea.addEventListener("input", () => draftValues[field.id] = textarea.value);
    return textarea;
  }

  function createNumberControl(field, templateField) {
    const wrapper = document.createElement("div");
    wrapper.className = "number-control";

    const minus = document.createElement("button");
    minus.type = "button";
    minus.className = "number-button";
    minus.textContent = "−";
    minus.setAttribute("aria-label", `Зменшити ${field.name}`);

    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "decimal";
    input.step = "any";
    input.className = "control number-input";
    input.value = draftValues[field.id] ?? "";
    input.placeholder = templateField.required ? "Введіть число" : "Не задано";
    input.addEventListener("input", () => draftValues[field.id] = input.value);

    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "number-button";
    plus.textContent = "+";
    plus.setAttribute("aria-label", `Збільшити ${field.name}`);

    const changeBy = direction => {
      const step = normalizePositiveStep(field.step);
      const current = parseOptionalNumber(input.value);
      const base = current === null ? 0 : current;
      const next = addWithoutFloatingNoise(base, direction * step, step);
      input.value = String(next);
      draftValues[field.id] = input.value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    minus.addEventListener("click", () => changeBy(-1));
    plus.addEventListener("click", () => changeBy(1));

    wrapper.append(minus, input, plus);
    return wrapper;
  }

  function createSelectControl(field, templateField) {
    const values = sortedFieldValues(field);

    if (!values.length) {
      const button = actionButton("Додати перше значення", () => openFieldDialog(field.id));
      button.className = "button";
      return button;
    }

    if (state.settings.quickButtons && values.length <= 5) {
      const wrapper = document.createElement("div");
      wrapper.className = "quick-options";

      const renderSelection = () => {
        [...wrapper.children].forEach(button => {
          button.classList.toggle("selected", button.dataset.valueId === String(draftValues[field.id] ?? ""));
        });
      };

      if (!templateField.required) {
        const emptyButton = document.createElement("button");
        emptyButton.type = "button";
        emptyButton.className = "quick-option empty-option";
        emptyButton.dataset.valueId = "";
        emptyButton.textContent = "Не вибрано";
        emptyButton.addEventListener("click", () => {
          draftValues[field.id] = "";
          renderSelection();
        });
        wrapper.appendChild(emptyButton);
      }

      values.forEach(value => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "quick-option";
        button.dataset.valueId = value.id;
        button.textContent = value.label;

        button.addEventListener("click", () => {
          if (!templateField.required && draftValues[field.id] === value.id) {
            draftValues[field.id] = "";
          } else {
            draftValues[field.id] = value.id;
          }
          renderSelection();
        });

        wrapper.appendChild(button);
      });

      renderSelection();
      return wrapper;
    }

    const select = document.createElement("select");
    select.className = "control";
    select.innerHTML = [
      '<option value="">— Не вибрано —</option>',
      ...values.map(value =>
        `<option value="${escapeHtml(value.id)}"${draftValues[field.id] === value.id ? " selected" : ""}>${escapeHtml(value.label)}</option>`
      )
    ].join("");
    select.value = draftValues[field.id] ?? "";
    select.addEventListener("change", () => draftValues[field.id] = select.value);
    return select;
  }

  function renderFieldsView() {
    el.fieldsList.innerHTML = "";

    state.fields.forEach((field, index) => {
      const card = document.createElement("div");
      card.className = "card field-card";

      const typeLabel = {
        datetime: "Дата/час",
        select: "Список",
        text: "Текст",
        number: "Цифровий"
      }[field.type] || field.type;

      card.innerHTML = `
        <div class="field-card-header">
          <div>
            <h3 class="field-card-title">${escapeHtml(field.name)}</h3>
            <div class="meta">
              <span class="badge">№ ${index + 1}</span>
              <span class="badge">${typeLabel}</span>
              ${field.type === "select" ? `<span class="badge">${field.values?.length || 0} знач.</span>` : ""}
              ${field.type === "number" ? `<span class="badge">крок ${escapeHtml(field.step)}</span>` : ""}
              ${field.system ? '<span class="badge">Системне</span>' : ""}
            </div>
          </div>
        </div>
      `;

      const actions = document.createElement("div");
      actions.className = "card-actions";

      if (field.system) {
        const note = document.createElement("span");
        note.className = "muted";
        note.textContent = "Системне поле завжди залишається першим.";
        actions.appendChild(note);
      } else {
        const up = actionButton("↑ Вище", () => moveGlobalField(field.id, -1));
        const down = actionButton("↓ Нижче", () => moveGlobalField(field.id, 1));
        up.disabled = index <= 1;
        down.disabled = index >= state.fields.length - 1;

        actions.append(
          up,
          down,
          actionButton("Редагувати", () => openFieldDialog(field.id)),
          actionButton("Видалити", () => deleteField(field.id), true)
        );
      }

      card.appendChild(actions);
      el.fieldsList.appendChild(card);
    });
  }

  function moveGlobalField(fieldId, direction) {
    const index = state.fields.findIndex(field => field.id === fieldId);
    const target = index + direction;

    if (index <= 0 || target < 1 || target >= state.fields.length) return;

    [state.fields[index], state.fields[target]] = [state.fields[target], state.fields[index]];
    renderFieldsView();
    scheduleSave();
    toast("Глобальний порядок змінено");
  }

  function renderTemplatesView() {
    el.templatesList.innerHTML = "";

    state.templates.forEach(template => {
      const card = document.createElement("div");
      card.className = "card field-card";

      const fieldNames = template.fields
        .map(item => getField(item.fieldId)?.name)
        .filter(Boolean)
        .join(", ");

      card.innerHTML = `
        <div class="field-card-header">
          <div>
            <h3 class="field-card-title">${escapeHtml(template.name)}</h3>
            <div class="meta"><span class="badge">${template.fields.length} полів</span></div>
          </div>
        </div>
        <p class="muted">${escapeHtml(fieldNames)}</p>
      `;

      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(
        actionButton("Редагувати", () => openTemplateDialog(template.id)),
        actionButton("Створити копію", () => openTemplateDialog(null, template.id))
      );

      if (state.templates.length > 1) {
        actions.append(actionButton("Видалити", () => deleteTemplate(template.id), true));
      }

      card.appendChild(actions);
      el.templatesList.appendChild(card);
    });
  }

  function renderHistoryView() {
    el.historyList.innerHTML = "";

    if (!state.history.length) {
      el.historyList.innerHTML = '<div class="card empty-state">Історія поки порожня.</div>';
      return;
    }

    state.history.forEach(item => {
      const card = document.createElement("div");
      card.className = "card field-card";
      const templateName = getTemplate(item.templateId)?.name || item.templateName || "Видалений шаблон";
      const dateText = new Date(item.createdAt).toLocaleString("uk-UA");

      card.innerHTML = `
        <div class="field-card-header">
          <div>
            <h3 class="field-card-title">${escapeHtml(templateName)}</h3>
            <div class="meta"><span class="badge">${escapeHtml(dateText)}</span></div>
          </div>
        </div>
        <div class="history-content">${escapeHtml(item.text)}</div>
      `;

      const actions = document.createElement("div");
      actions.className = "card-actions";
      actions.append(
        actionButton("Копіювати", () => copyText(item.text, true)),
        actionButton("Відкрити", () => loadHistoryItem(item)),
        actionButton("Видалити", () => deleteHistoryItem(item.id), true)
      );

      card.appendChild(actions);
      el.historyList.appendChild(card);
    });
  }

  function renderSettingsView() {
    el.themeSelect.value = state.settings.theme;
    el.autoCopyCheckbox.checked = !!state.settings.autoCopy;
    el.resetAfterShareCheckbox.checked = !!state.settings.resetAfterShare;
    el.quickButtonsCheckbox.checked = state.settings.quickButtons !== false;
  }

  function resetDraft(preservePinned) {
    const template = getTemplate(currentTemplateId);
    if (!template) {
      draftValues = {};
      reportText = "";
      return;
    }

    const previous = draftValues;
    draftValues = {};

    template.fields.forEach(templateField => {
      const field = getField(templateField.fieldId);
      if (!field) return;

      if (field.type === "datetime") {
        draftValues[field.id] = nowLocalInput();
        return;
      }

      if (preservePinned && templateField.keepOnReset && previous[field.id] !== undefined) {
        draftValues[field.id] = previous[field.id];
        return;
      }

      draftValues[field.id] = resolveDefaultValue(field, templateField);
    });

    reportText = "";
  }

  function resolveDefaultValue(field, templateField) {
    const hasTemplateDefault = Object.prototype.hasOwnProperty.call(templateField, "defaultValue")
      && templateField.defaultValue !== null;

    const value = hasTemplateDefault ? templateField.defaultValue : field.globalDefault;

    if (field.type === "select") {
      return field.values?.some(item => item.id === value) ? value : "";
    }

    if (field.type === "number") {
      return normalizeOptionalNumberString(value);
    }

    return String(value ?? "");
  }

  function generateReport() {
    const template = getTemplate(currentTemplateId);
    if (!template) return toast("Немає шаблону");

    const lines = [];
    const errors = [];

    template.fields.forEach(templateField => {
      const field = getField(templateField.fieldId);
      if (!field) return;

      const raw = draftValues[field.id];
      let valueText = "";

      if (field.type === "datetime") {
        valueText = formatDateTime(raw);
      } else if (field.type === "text") {
        valueText = String(raw ?? "").trim();
      } else if (field.type === "number") {
        valueText = normalizeOptionalNumberString(raw);
      } else if (field.type === "select") {
        valueText = field.values?.find(value => value.id === raw)?.label || "";
      }

      if (templateField.required && isEmpty(valueText)) {
        errors.push(field.name);
      }

      lines.push(`${field.name}: ${valueText}`);

      if (field.type === "select" && raw) {
        rememberRecent(field.id, raw);
      }
    });

    if (errors.length) {
      toast(`Заповніть: ${errors.join(", ")}`);
      focusFirstInvalid(errors[0]);
      return;
    }

    reportText = lines.join("\n");
    el.reportOutput.value = reportText;

    const historyItem = {
      id: uid("report"),
      templateId: template.id,
      templateName: template.name,
      createdAt: new Date().toISOString(),
      text: reportText,
      values: clone(draftValues)
    };

    if (!state.history[0] || state.history[0].text !== reportText) {
      state.history.unshift(historyItem);
      state.history = state.history.slice(0, 200);
    }

    renderHistoryView();
    scheduleSave();

    if (state.settings.autoCopy) {
      copyText(reportText, false).then(() => toast("Звіт створено та скопійовано"));
    } else {
      toast("Звіт створено");
    }
  }

  function focusFirstInvalid(fieldName) {
    const field = state.fields.find(item => item.name === fieldName);
    if (!field) return;
    document.querySelector(`[data-field-id="${cssEscape(field.id)}"] input, [data-field-id="${cssEscape(field.id)}"] select, [data-field-id="${cssEscape(field.id)}"] textarea`)?.focus();
  }

  async function copyCurrentReport(showMessage) {
    if (!reportText.trim()) generateReport();
    if (!reportText.trim()) return;
    await copyText(reportText, showMessage);
  }

  async function copyText(text, showMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        helper.remove();
      }

      if (showMessage) toast("Скопійовано");
      return true;
    } catch (error) {
      console.error(error);
      toast("Не вдалося скопіювати");
      return false;
    }
  }

  async function shareCurrentReport() {
    if (!reportText.trim()) generateReport();
    if (!reportText.trim()) return;

    try {
      if (navigator.share) {
        await navigator.share({ text: reportText });
        if (state.settings.resetAfterShare) {
          resetDraft(true);
          renderReportView();
        }
      } else {
        await copyText(reportText, false);
        toast("Текст скопійовано — вставте його у потрібний застосунок");
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.error(error);
        toast("Не вдалося поділитися");
      }
    }
  }

  function rememberRecent(fieldId, valueId) {
    const list = Array.isArray(state.recent[fieldId]) ? state.recent[fieldId] : [];
    state.recent[fieldId] = [valueId, ...list.filter(id => id !== valueId)].slice(0, 5);
  }

  function sortedFieldValues(field) {
    const values = [...(field.values || [])];
    const recent = state.recent[field.id] || [];
    const order = new Map(recent.map((id, index) => [id, index]));

    return values.sort((a, b) => {
      const aIndex = order.has(a.id) ? order.get(a.id) : 999;
      const bIndex = order.has(b.id) ? order.get(b.id) : 999;
      return aIndex - bIndex || a.label.localeCompare(b.label, "uk");
    });
  }

  function openFieldDialog(fieldId = null) {
    const existing = fieldId ? getField(fieldId) : null;

    fieldEditorDraft = existing ? clone(existing) : {
      id: uid("field"),
      name: "",
      type: "select",
      system: false,
      values: [{ id: uid("value"), label: "" }],
      globalDefault: null,
      step: 1
    };

    el.fieldDialogTitle.textContent = existing ? "Редагування поля" : "Нове поле";
    el.fieldIdInput.value = fieldEditorDraft.id;
    el.fieldNameInput.value = fieldEditorDraft.name || "";
    el.fieldTypeSelect.value = fieldEditorDraft.type;
    renderFieldEditor();
    el.fieldDialog.showModal();
    setTimeout(() => el.fieldNameInput.focus(), 40);
  }

  function renderFieldEditor() {
    const type = el.fieldTypeSelect.value;
    fieldEditorDraft.type = type;

    el.fieldValuesBlock.classList.toggle("hidden", type !== "select");
    el.fieldTextDefaultBlock.classList.toggle("hidden", type !== "text");
    el.fieldNumberBlock.classList.toggle("hidden", type !== "number");

    if (type === "text") {
      el.fieldTextDefaultInput.value = String(fieldEditorDraft.globalDefault ?? "");
      return;
    }

    if (type === "number") {
      el.fieldNumberDefaultInput.value = normalizeOptionalNumberString(fieldEditorDraft.globalDefault);
      el.fieldNumberStepInput.value = String(normalizePositiveStep(fieldEditorDraft.step));
      return;
    }

    if (!Array.isArray(fieldEditorDraft.values)) fieldEditorDraft.values = [];
    el.fieldValuesEditor.innerHTML = "";

    fieldEditorDraft.values.forEach((value, index) => {
      const row = document.createElement("div");
      row.className = "value-row";

      const input = document.createElement("input");
      input.className = "control";
      input.value = value.label;
      input.placeholder = "Значення";
      input.addEventListener("input", () => value.label = input.value);

      const remove = actionButton("✕", () => {
        fieldEditorDraft.values.splice(index, 1);
        if (fieldEditorDraft.globalDefault === value.id) fieldEditorDraft.globalDefault = null;
        renderFieldEditor();
      }, true);

      row.append(input, remove);
      el.fieldValuesEditor.appendChild(row);
    });

    if (!fieldEditorDraft.values.length) {
      el.fieldValuesEditor.innerHTML = '<div class="empty-state">Значень ще немає.</div>';
    }

    el.fieldSelectDefault.innerHTML = [
      '<option value="">— Порожньо —</option>',
      ...fieldEditorDraft.values.map(value =>
        `<option value="${escapeHtml(value.id)}"${fieldEditorDraft.globalDefault === value.id ? " selected" : ""}>${escapeHtml(value.label || "(без назви)")}</option>`
      )
    ].join("");
    el.fieldSelectDefault.value = fieldEditorDraft.globalDefault || "";
  }

  function saveFieldFromDialog() {
    const name = el.fieldNameInput.value.trim();
    const type = el.fieldTypeSelect.value;

    if (!name) return toast("Вкажіть назву поля");

    const duplicate = state.fields.find(field =>
      field.id !== fieldEditorDraft.id && field.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) return toast("Поле з такою назвою вже існує");

    fieldEditorDraft.name = name;
    fieldEditorDraft.type = type;

    if (type === "select") {
      fieldEditorDraft.values = fieldEditorDraft.values
        .map(value => ({ ...value, label: value.label.trim() }))
        .filter(value => value.label);

      const labels = fieldEditorDraft.values.map(value => value.label.toLowerCase());
      if (new Set(labels).size !== labels.length) {
        return toast("Значення списку не повинні повторюватися");
      }

      fieldEditorDraft.globalDefault = el.fieldSelectDefault.value || null;
      if (!fieldEditorDraft.values.some(value => value.id === fieldEditorDraft.globalDefault)) {
        fieldEditorDraft.globalDefault = null;
      }
      delete fieldEditorDraft.step;
    } else if (type === "number") {
      const defaultValue = el.fieldNumberDefaultInput.value.trim();
      const stepValue = Number(el.fieldNumberStepInput.value);

      if (defaultValue !== "" && !Number.isFinite(Number(defaultValue))) {
        return toast("Глобальне значення має бути числом або порожнім");
      }
      if (!Number.isFinite(stepValue) || stepValue <= 0) {
        return toast("Крок має бути числом більшим за нуль");
      }

      fieldEditorDraft.values = [];
      fieldEditorDraft.globalDefault = defaultValue;
      fieldEditorDraft.step = stepValue;
    } else {
      fieldEditorDraft.values = [];
      fieldEditorDraft.globalDefault = el.fieldTextDefaultInput.value;
      delete fieldEditorDraft.step;
    }

    const index = state.fields.findIndex(field => field.id === fieldEditorDraft.id);
    if (index >= 0) {
      const previousType = state.fields[index].type;
      state.fields[index] = clone(fieldEditorDraft);

      if (previousType !== fieldEditorDraft.type) {
        state.templates.forEach(template => {
          template.fields.forEach(item => {
            if (item.fieldId === fieldEditorDraft.id) item.defaultValue = null;
          });
        });
      }
    } else {
      state.fields.push(clone(fieldEditorDraft));
    }

    el.fieldDialog.close();
    renderAll();
    scheduleSave();
    toast("Поле збережено");
  }

  function deleteField(fieldId) {
    const field = getField(fieldId);
    if (!field || field.system) return;

    if (!confirm(`Видалити поле «${field.name}» з усіх шаблонів?`)) return;

    state.fields = state.fields.filter(item => item.id !== fieldId);
    state.templates.forEach(template => {
      template.fields = template.fields.filter(item => item.fieldId !== fieldId);
    });
    delete state.recent[fieldId];
    delete draftValues[fieldId];

    renderAll();
    scheduleSave();
    toast("Поле видалено");
  }

  function openTemplateDialog(templateId = null, sourceTemplateId = null) {
    const existing = templateId ? getTemplate(templateId) : null;
    const source = sourceTemplateId ? getTemplate(sourceTemplateId) : null;

    if (existing) {
      templateEditorDraft = clone(existing);
    } else if (source) {
      templateEditorDraft = clone(source);
      templateEditorDraft.id = uid("template");
      templateEditorDraft.name = uniqueCopyName(source.name);
    } else {
      templateEditorDraft = {
        id: uid("template"),
        name: "",
        fields: [{ fieldId: SYSTEM_DATETIME_ID, required: true, defaultValue: null, keepOnReset: false }]
      };
    }

    if (!templateEditorDraft.fields.some(item => item.fieldId === SYSTEM_DATETIME_ID)) {
      templateEditorDraft.fields.unshift({
        fieldId: SYSTEM_DATETIME_ID,
        required: true,
        defaultValue: null,
        keepOnReset: false
      });
    }

    el.templateDialogTitle.textContent = existing
      ? "Редагування шаблону"
      : source
        ? "Новий шаблон на основі існуючого"
        : "Новий шаблон";

    el.templateIdInput.value = templateEditorDraft.id;
    el.templateNameInput.value = templateEditorDraft.name || "";
    renderTemplateEditor();
    el.templateDialog.showModal();
    setTimeout(() => el.templateNameInput.focus(), 40);
  }

  function uniqueCopyName(sourceName) {
    const base = `${sourceName} — копія`;
    if (!state.templates.some(template => template.name === base)) return base;

    let number = 2;
    while (state.templates.some(template => template.name === `${base} ${number}`)) number += 1;
    return `${base} ${number}`;
  }

  function renderTemplateEditor() {
    el.templateFieldsEditor.innerHTML = "";

    templateEditorDraft.fields.forEach((templateField, index) => {
      const field = getField(templateField.fieldId);
      if (!field) return;

      const row = document.createElement("div");
      row.className = "template-field-row";

      const header = document.createElement("div");
      header.className = "template-field-row-header";

      const title = document.createElement("h4");
      title.textContent = field.name;

      const rowActions = document.createElement("div");
      rowActions.className = "row-actions";

      if (!field.system) {
        rowActions.append(
          actionButton("↑", () => moveTemplateField(index, -1)),
          actionButton("↓", () => moveTemplateField(index, 1)),
          actionButton("✕", () => {
            templateEditorDraft.fields.splice(index, 1);
            renderTemplateEditor();
          }, true)
        );
      }

      header.append(title, rowActions);
      row.appendChild(header);

      const options = document.createElement("div");
      options.className = "template-field-options";

      const required = checkboxLine("Обов’язкове", templateField.required, checked => {
        templateField.required = checked;
        if (checked && templateField.defaultValue === "") templateField.defaultValue = null;
        renderTemplateEditor();
      });

      const keep = checkboxLine("Не очищати у новому звіті", templateField.keepOnReset, checked => {
        templateField.keepOnReset = checked;
      });

      if (field.system) {
        required.querySelector("input").disabled = true;
        keep.querySelector("input").disabled = true;
      }

      options.append(required, keep);
      row.appendChild(options);
      row.appendChild(createTemplateDefaultEditor(field, templateField));
      el.templateFieldsEditor.appendChild(row);
    });

    const used = new Set(templateEditorDraft.fields.map(item => item.fieldId));
    const available = state.fields.filter(field => !used.has(field.id));

    el.templateAddFieldSelect.innerHTML = available.length
      ? available.map(field => `<option value="${escapeHtml(field.id)}">${escapeHtml(field.name)}</option>`).join("")
      : '<option value="">Усі поля вже додано</option>';

    el.templateAddFieldButton.disabled = !available.length;
  }

  function createTemplateDefaultEditor(field, templateField) {
    const container = document.createElement("div");
    container.className = "stack compact-stack";

    if (field.type === "datetime") {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Автоматично заповнюється поточною датою та часом.";
      container.appendChild(note);
      return container;
    }

    const label = document.createElement("label");
    label.className = "field-label";
    label.textContent = "Значення за замовчуванням у шаблоні";
    container.appendChild(label);

    if (field.type === "select") {
      const select = document.createElement("select");
      select.className = "control";

      const currentValue = templateField.defaultValue === null || templateField.defaultValue === undefined
        ? INHERIT_DEFAULT
        : templateField.defaultValue === ""
          ? EMPTY_DEFAULT
          : templateField.defaultValue;

      select.innerHTML = [
        `<option value="${INHERIT_DEFAULT}">Використовувати глобальне</option>`,
        ...(!templateField.required ? [`<option value="${EMPTY_DEFAULT}">Порожнє значення</option>`] : []),
        ...(field.values || []).map(value =>
          `<option value="${escapeHtml(value.id)}">${escapeHtml(value.label)}</option>`
        )
      ].join("");
      select.value = currentValue;

      select.addEventListener("change", () => {
        templateField.defaultValue = select.value === INHERIT_DEFAULT
          ? null
          : select.value === EMPTY_DEFAULT
            ? ""
            : select.value;
      });

      container.appendChild(select);
      return container;
    }

    const modeSelect = document.createElement("select");
    modeSelect.className = "control";

    const mode = templateField.defaultValue === null || templateField.defaultValue === undefined
      ? "inherit"
      : templateField.defaultValue === ""
        ? "empty"
        : "custom";

    modeSelect.innerHTML = [
      '<option value="inherit">Використовувати глобальне</option>',
      ...(!templateField.required ? ['<option value="empty">Порожнє значення</option>'] : []),
      '<option value="custom">Власне значення</option>'
    ].join("");
    modeSelect.value = mode;

    const customInput = field.type === "number"
      ? document.createElement("input")
      : document.createElement("textarea");

    customInput.className = "control";
    customInput.classList.toggle("hidden", mode !== "custom");

    if (field.type === "number") {
      customInput.type = "number";
      customInput.inputMode = "decimal";
      customInput.step = "any";
      customInput.value = mode === "custom" ? normalizeOptionalNumberString(templateField.defaultValue) : "";
    } else {
      customInput.rows = 2;
      customInput.value = mode === "custom" ? String(templateField.defaultValue ?? "") : "";
    }

    modeSelect.addEventListener("change", () => {
      const selectedMode = modeSelect.value;

      if (selectedMode === "inherit") {
        templateField.defaultValue = null;
        customInput.classList.add("hidden");
      } else if (selectedMode === "empty") {
        templateField.defaultValue = "";
        customInput.value = "";
        customInput.classList.add("hidden");
      } else {
        if (field.type === "number") {
          templateField.defaultValue = normalizeOptionalNumberString(field.globalDefault) || "0";
        } else {
          templateField.defaultValue = String(field.globalDefault ?? "");
        }
        customInput.value = String(templateField.defaultValue);
        customInput.classList.remove("hidden");
        customInput.focus();
      }
    });

    customInput.addEventListener("input", () => {
      templateField.defaultValue = customInput.value;
    });

    container.append(modeSelect, customInput);
    return container;
  }

  function addFieldToTemplateEditor() {
    const fieldId = el.templateAddFieldSelect.value;
    if (!fieldId) return;

    const newItem = {
      fieldId,
      required: false,
      defaultValue: null,
      keepOnReset: false
    };

    const globalOrder = new Map(state.fields.map((field, index) => [field.id, index]));
    const newOrder = globalOrder.get(fieldId) ?? Number.MAX_SAFE_INTEGER;

    let insertAt = templateEditorDraft.fields.length;
    for (let index = 1; index < templateEditorDraft.fields.length; index += 1) {
      const existingOrder = globalOrder.get(templateEditorDraft.fields[index].fieldId) ?? Number.MAX_SAFE_INTEGER;
      if (existingOrder > newOrder) {
        insertAt = index;
        break;
      }
    }

    templateEditorDraft.fields.splice(insertAt, 0, newItem);
    renderTemplateEditor();
  }

  function moveTemplateField(index, direction) {
    const target = index + direction;
    if (target < 1 || target >= templateEditorDraft.fields.length) return;

    [templateEditorDraft.fields[index], templateEditorDraft.fields[target]] =
      [templateEditorDraft.fields[target], templateEditorDraft.fields[index]];

    renderTemplateEditor();
  }

  function saveTemplateFromDialog() {
    const name = el.templateNameInput.value.trim();
    if (!name) return toast("Вкажіть назву шаблону");

    const duplicate = state.templates.find(template =>
      template.id !== templateEditorDraft.id && template.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) return toast("Шаблон із такою назвою вже існує");

    for (const templateField of templateEditorDraft.fields) {
      const field = getField(templateField.fieldId);
      if (!field) continue;

      if (field.type === "number" && templateField.defaultValue !== null && templateField.defaultValue !== "") {
        if (!Number.isFinite(Number(templateField.defaultValue))) {
          return toast(`У полі «${field.name}» default має бути числом`);
        }
        templateField.defaultValue = normalizeOptionalNumberString(templateField.defaultValue);
      }
    }

    templateEditorDraft.name = name;
    templateEditorDraft.fields = templateEditorDraft.fields.filter(item => getField(item.fieldId));

    if (!templateEditorDraft.fields.some(item => item.fieldId === SYSTEM_DATETIME_ID)) {
      templateEditorDraft.fields.unshift({
        fieldId: SYSTEM_DATETIME_ID,
        required: true,
        defaultValue: null,
        keepOnReset: false
      });
    }

    const index = state.templates.findIndex(template => template.id === templateEditorDraft.id);
    if (index >= 0) {
      state.templates[index] = clone(templateEditorDraft);
    } else {
      state.templates.push(clone(templateEditorDraft));
    }

    currentTemplateId = templateEditorDraft.id;
    state.lastTemplateId = currentTemplateId;
    resetDraft(false);

    el.templateDialog.close();
    renderAll();
    scheduleSave();
    toast("Шаблон збережено");
  }

  function deleteTemplate(templateId) {
    if (state.templates.length <= 1) return toast("Має залишитися хоча б один шаблон");

    const template = getTemplate(templateId);
    if (!template || !confirm(`Видалити шаблон «${template.name}»?`)) return;

    state.templates = state.templates.filter(item => item.id !== templateId);

    if (currentTemplateId === templateId) {
      currentTemplateId = state.templates[0].id;
      state.lastTemplateId = currentTemplateId;
      resetDraft(false);
    }

    renderAll();
    scheduleSave();
    toast("Шаблон видалено");
  }

  function clearHistory() {
    if (!state.history.length) return;
    if (!confirm("Очистити всю історію звітів?")) return;

    state.history = [];
    renderHistoryView();
    scheduleSave();
    toast("Історію очищено");
  }

  function deleteHistoryItem(id) {
    state.history = state.history.filter(item => item.id !== id);
    renderHistoryView();
    scheduleSave();
  }

  function loadHistoryItem(item) {
    const template = getTemplate(item.templateId);
    if (!template) return toast("Шаблон цього звіту вже видалено");

    currentTemplateId = template.id;
    state.lastTemplateId = currentTemplateId;
    draftValues = clone(item.values || {});
    reportText = item.text || "";

    showView("report");
    renderReportView();
    scheduleSave();
    toast("Звіт відкрито");
  }

  function exportBackup() {
    const payload = {
      application: "Text Report Generator",
      schemaVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      data: state
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `report-generator-backup-${dateFilePart()}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    toast("Резервну копію створено");
  }

  async function importBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const parsed = JSON.parse(await file.text());
      const imported = parsed.data || parsed;

      if (!imported || !Array.isArray(imported.fields) || !Array.isArray(imported.templates)) {
        throw new Error("Невірний формат");
      }

      if (!confirm("Імпорт замінить поточні поля, шаблони, налаштування та історію. Продовжити?")) return;

      state = normalizeState(imported);
      currentTemplateId = getTemplate(state.lastTemplateId)?.id || state.templates[0].id;
      resetDraft(false);
      applyTheme();
      renderAll();
      await storage.save(state);
      toast(`Дані імпортовано. Формат оновлено до v${APP_VERSION}`);
    } catch (error) {
      console.error(error);
      toast("Не вдалося імпортувати файл");
    }
  }

  async function resetApplication() {
    if (!confirm("Скинути всі поля, шаблони, налаштування та історію?")) return;
    if (!confirm("Цю дію не можна скасувати без резервної копії. Продовжити?")) return;

    state = clone(DEFAULT_STATE);
    currentTemplateId = state.lastTemplateId;
    resetDraft(false);
    applyTheme();
    renderAll();
    await storage.save(state);
    toast("Дані скинуто");
  }

  function applyTheme() {
    const theme = state.settings.theme || "system";
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.dataset.theme = theme;
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => storage.save(state), 200);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && ["http:", "https:"].includes(location.protocol)) {
      navigator.serviceWorker.register("service-worker.js").catch(console.warn);
    }
  }

  async function installApp() {
    if (!deferredInstallPrompt) {
      toast("Відкрийте меню браузера та виберіть «Додати на головний екран»");
      return;
    }

    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    el.installButton.classList.add("hidden");
    el.installSettingsButton.classList.add("hidden");
  }

  function addLongPress(node, callback) {
    let timer = null;
    let startX = 0;
    let startY = 0;

    const cancel = () => {
      clearTimeout(timer);
      timer = null;
    };

    node.addEventListener("pointerdown", event => {
      if (event.target.closest("button,input,select,textarea")) return;
      startX = event.clientX;
      startY = event.clientY;
      timer = setTimeout(() => {
        timer = null;
        callback();
      }, 650);
    });

    node.addEventListener("pointermove", event => {
      if (Math.abs(event.clientX - startX) > 10 || Math.abs(event.clientY - startY) > 10) cancel();
    });
    node.addEventListener("pointerup", cancel);
    node.addEventListener("pointercancel", cancel);
  }

  function getField(id) {
    return state.fields.find(field => field.id === id);
  }

  function getTemplate(id) {
    return state.templates.find(template => template.id === id);
  }

  function actionButton(text, handler, danger = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `small-button${danger ? " danger" : ""}`;
    button.textContent = text;
    button.addEventListener("click", handler);
    return button;
  }

  function checkboxLine(text, checked, handler) {
    const label = document.createElement("label");
    label.className = "checkbox-line";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !!checked;
    input.addEventListener("change", () => handler(input.checked));

    const span = document.createElement("span");
    span.textContent = text;
    label.append(input, span);
    return label;
  }

  function nowLocalInput() {
    const date = new Date();
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
  }

  function formatDateTime(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}` : String(value || "");
  }

  function normalizeOptionalNumberString(value) {
    if (value === null || value === undefined || String(value).trim() === "") return "";
    const number = Number(value);
    return Number.isFinite(number) ? String(number) : "";
  }

  function parseOptionalNumber(value) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizePositiveStep(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 1;
  }

  function addWithoutFloatingNoise(base, delta, step) {
    const decimals = Math.min(10, Math.max(decimalPlaces(base), decimalPlaces(delta), decimalPlaces(step)));
    return Number((base + delta).toFixed(decimals));
  }

  function decimalPlaces(value) {
    const text = String(value);
    if (text.includes("e-")) return Number(text.split("e-")[1]) || 0;
    return (text.split(".")[1] || "").length;
  }

  function isEmpty(value) {
    return value === null || value === undefined || String(value).trim() === "";
  }

  function dateFilePart() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function uid(prefix) {
    return globalThis.crypto?.randomUUID
      ? `${prefix}-${crypto.randomUUID()}`
      : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function cssEscape(value) {
    return window.CSS?.escape ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function toast(message) {
    clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.add("show");
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2700);
  }
})();
