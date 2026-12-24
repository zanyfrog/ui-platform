"use strict";
(() => {
  // node_modules/@ui-base/core/src/utils.js
  var idCounter = 0;
  var TRUE_VALUES = /* @__PURE__ */ new Set(["true", "1", "yes", "y", "on", "checked"]);
  var FALSE_VALUES = /* @__PURE__ */ new Set(["false", "0", "no", "n", "off", "unchecked"]);
  function createId(prefix = "mt") {
    idCounter += 1;
    return `${prefix}-${idCounter}`;
  }
  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
  function parseBoolean(value, defaultValue = false) {
    if (value === true || value === false) return value;
    if (value === null || value === void 0) return defaultValue;
    const normalized = String(value).trim().toLowerCase();
    if (TRUE_VALUES.has(normalized)) return true;
    if (FALSE_VALUES.has(normalized)) return false;
    return defaultValue;
  }
  function booleanToAttribute(value) {
    return parseBoolean(value) ? "true" : "false";
  }
  function defineUiBaseElement(tagName, elementClass) {
    installCssClassProperty(elementClass);
    if (!customElements.get(tagName)) customElements.define(tagName, elementClass);
    return elementClass;
  }
  function cssClassTokens(element) {
    return String(element?.getAttribute?.("css-class") ?? element?.cssClass ?? "").split(/\s+/).map((value) => value.trim()).filter(Boolean);
  }
  function applyCssClassToShadowRoot(element) {
    if (!element) return;
    const root = element.shadowRoot || element;
    const target = root.querySelector("[data-uib-css-class-root]") || Array.from(root.children).find((child) => child instanceof HTMLElement && child.localName !== "style");
    if (!target) return;
    const previous = element.__uibCssClassTokens || [];
    target.classList.remove(...previous);
    const next = cssClassTokens(element);
    if (next.length) target.classList.add(...next);
    element.__uibCssClassTokens = next;
  }
  function installCssClassProperty(elementClass) {
    const prototype = elementClass?.prototype;
    if (!prototype) return elementClass;
    if (!Object.getOwnPropertyDescriptor(prototype, "cssClass")) {
      Object.defineProperty(prototype, "cssClass", {
        configurable: true,
        enumerable: true,
        get() {
          return this.getAttribute("css-class") || "";
        },
        set(value) {
          setOrRemoveAttribute(this, "css-class", value);
        }
      });
    }
    const observed = Array.isArray(elementClass.observedAttributes) ? elementClass.observedAttributes : [];
    if (!observed.includes("css-class")) {
      Object.defineProperty(elementClass, "observedAttributes", {
        configurable: true,
        value: [...observed, "css-class"]
      });
    }
    if (typeof prototype.render === "function" && !prototype.__uibCssClassRenderWrapped) {
      const render = prototype.render;
      prototype.render = function renderWithCssClass(...args) {
        const result = render.apply(this, args);
        applyCssClassToShadowRoot(this);
        return result;
      };
      prototype.__uibCssClassRenderWrapped = true;
    }
    return elementClass;
  }
  function ensureGlobalStyle(id, cssText) {
    if (typeof document === "undefined") return;
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = cssText;
    document.head.append(style);
  }
  function setOrRemoveAttribute(element, name, value) {
    if (value === null || value === void 0 || value === false) {
      element.removeAttribute(name);
      return;
    }
    if (value === true) {
      element.setAttribute(name, "");
      return;
    }
    element.setAttribute(name, String(value));
  }
  function mergeIds(...ids) {
    return ids.flatMap((value) => String(value ?? "").split(/\s+/)).map((value) => value.trim()).filter(Boolean).filter((value, index, array) => array.indexOf(value) === index).join(" ");
  }

  // node_modules/@ui-base/core/src/localization.js
  var defaultLocale = "en";
  var currentLocale = defaultLocale;
  var messageCatalog = /* @__PURE__ */ new Map([
    [defaultLocale, {
      "common.help": "Help",
      "common.close": "Close",
      "common.menu": "Menu",
      "common.openMenu": "Open menu",
      "common.closeMenu": "Close menu",
      "common.required": "Required",
      "common.invalid": "Invalid",
      "toggle.null": "N/A",
      "toggle.true": "\u2713",
      "toggle.false": "\u2715",
      "toggle.nullAria": "Not applicable",
      "toggle.trueAria": "Yes",
      "toggle.falseAria": "No",
      "checkbox.defaultLabel": "Checkbox",
      "form.submit": "Submit",
      "form.next": "Next",
      "form.previous": "Previous"
    }]
  ]);
  function getUiBaseMessage(key, fallback = "", locale = currentLocale) {
    const normalizedKey = String(key || "");
    const preferred = messageCatalog.get(locale) || {};
    const defaults = messageCatalog.get(defaultLocale) || {};
    return preferred[normalizedKey] ?? defaults[normalizedKey] ?? fallback;
  }

  // node_modules/@ui-base/core/src/validation.js
  var VALIDATION_STATES = Object.freeze({
    VALID: "valid",
    INVALID: "invalid",
    WARNING: "warning",
    INFO: "info"
  });
  function isEmpty(value) {
    return value === null || value === void 0 || String(value).length === 0;
  }
  function hasConstraint(value) {
    return value !== null && value !== void 0 && String(value) !== "";
  }
  function validateValue(value, constraints = {}) {
    const label = constraints.label || constraints.name || "Value";
    if (constraints.required && isEmpty(value)) {
      return {
        valid: false,
        state: VALIDATION_STATES.INVALID,
        message: constraints.error || `${label} is required.`
      };
    }
    if (!isEmpty(value) && hasConstraint(constraints.minlength)) {
      const minLength = Number(constraints.minlength);
      if (Number.isFinite(minLength) && String(value).length < minLength) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be at least ${minLength} characters.`
        };
      }
    }
    if (!isEmpty(value) && hasConstraint(constraints.maxlength)) {
      const maxLength = Number(constraints.maxlength);
      if (Number.isFinite(maxLength) && String(value).length > maxLength) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be no more than ${maxLength} characters.`
        };
      }
    }
    if (!isEmpty(value) && constraints.pattern) {
      try {
        const pattern = new RegExp(constraints.pattern);
        if (!pattern.test(String(value))) {
          return {
            valid: false,
            state: VALIDATION_STATES.INVALID,
            message: constraints.error || `${label} is not in the expected format.`
          };
        }
      } catch {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: `The validation pattern for ${label} is invalid.`
        };
      }
    }
    if (!isEmpty(value) && constraints.type === "email") {
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(String(value))) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be a valid email address.`
        };
      }
    }
    if (!isEmpty(value) && constraints.type === "number") {
      const numberValue = Number(value);
      if (!Number.isFinite(numberValue)) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be a number.`
        };
      }
      if (hasConstraint(constraints.min) && numberValue < Number(constraints.min)) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be at least ${constraints.min}.`
        };
      }
      if (hasConstraint(constraints.max) && numberValue > Number(constraints.max)) {
        return {
          valid: false,
          state: VALIDATION_STATES.INVALID,
          message: constraints.error || `${label} must be no more than ${constraints.max}.`
        };
      }
    }
    return {
      valid: true,
      state: VALIDATION_STATES.VALID,
      message: ""
    };
  }

  // node_modules/@ui-base/core/src/metadata.js
  var MATURITY_LEVELS = Object.freeze({
    EXPERIMENTAL: "experimental",
    PREVIEW: "preview",
    STABLE: "stable",
    DEPRECATED: "deprecated",
    RETIRED: "retired"
  });

  // node_modules/@ui-base/core/src/base-element.js
  var UibBaseElement = class extends HTMLElement {
    static commonAttributes = [
      "name",
      "label",
      "help",
      "help-mode",
      "title",
      "disabled",
      "readonly",
      "required",
      "hidden",
      "invalid",
      "error",
      "css-class",
      "aria-label",
      "aria-describedby"
    ];
    constructor() {
      super();
      this._uibId = createId(this.localName || "uib-component");
    }
    get componentId() {
      return this.id || this._uibId;
    }
    get name() {
      return this.getAttribute("name") || "";
    }
    set name(value) {
      setOrRemoveAttribute(this, "name", value);
    }
    get label() {
      return this.getAttribute("label") || "";
    }
    set label(value) {
      setOrRemoveAttribute(this, "label", value);
    }
    get help() {
      return this.getAttribute("help") || "";
    }
    set help(value) {
      setOrRemoveAttribute(this, "help", value);
    }
    get helpMode() {
      const mode = (this.getAttribute("help-mode") || "").toLowerCase();
      return mode === "inline" ? "inline" : "tooltip";
    }
    set helpMode(value) {
      setOrRemoveAttribute(this, "help-mode", value);
    }
    get titleText() {
      return this.getAttribute("title") || "";
    }
    set titleText(value) {
      setOrRemoveAttribute(this, "title", value);
    }
    get disabled() {
      return this.hasAttribute("disabled");
    }
    set disabled(value) {
      this.toggleAttribute("disabled", Boolean(value));
    }
    get readonly() {
      return this.hasAttribute("readonly");
    }
    set readonly(value) {
      this.toggleAttribute("readonly", Boolean(value));
    }
    get required() {
      return this.hasAttribute("required");
    }
    set required(value) {
      this.toggleAttribute("required", Boolean(value));
    }
    get invalid() {
      return this.hasAttribute("invalid");
    }
    set invalid(value) {
      this.toggleAttribute("invalid", Boolean(value));
    }
    get error() {
      return this.getAttribute("error") || "";
    }
    set error(value) {
      setOrRemoveAttribute(this, "error", value);
    }
    get ariaLabel() {
      return this.getAttribute("aria-label") || "";
    }
    get ariaDescribedBy() {
      return this.getAttribute("aria-describedby") || "";
    }
    get cssClass() {
      return this.getAttribute("css-class") || "";
    }
    set cssClass(value) {
      setOrRemoveAttribute(this, "css-class", value);
    }
    describedBy(...internalIds) {
      return mergeIds(this.ariaDescribedBy, ...internalIds);
    }
    emitMtEvent(type, detail = {}, options = {}) {
      this.dispatchEvent(new CustomEvent(type, {
        bubbles: options.bubbles ?? true,
        composed: options.composed ?? true,
        cancelable: options.cancelable ?? false,
        detail
      }));
    }
    emitValueChange(componentEventName, oldValue, newValue, extra = {}) {
      const detail = {
        name: this.name,
        oldValue,
        newValue,
        ...extra
      };
      this.emitMtEvent("change", detail);
      if (componentEventName) this.emitMtEvent(componentEventName, detail);
    }
    attributeChangedCallback() {
      if (this.isConnected && typeof this.render === "function") this.render();
    }
  };

  // node_modules/@ui-base/ui/src/content/uib-heading.js
  var styles = `
:host{--uib-heading-level-size:4.7rem;--uib-heading-compact-level-size:2.7rem;--uib-heading-large-level-size:5.4rem;display:block;color:var(--uib-heading-color,var(--uib-heading-headline-color,var(--uib-color-ink,#13294b)));font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);text-align:var(--uib-heading-align,start)}:host([level="2"]){--uib-heading-level-size:3.7rem;--uib-heading-compact-level-size:2.35rem;--uib-heading-large-level-size:4.55rem}:host([level="3"]){--uib-heading-level-size:3rem;--uib-heading-compact-level-size:2rem;--uib-heading-large-level-size:3.75rem}:host([level="4"]){--uib-heading-level-size:2.35rem;--uib-heading-compact-level-size:1.7rem;--uib-heading-large-level-size:3rem}:host([level="5"]){--uib-heading-level-size:1.85rem;--uib-heading-compact-level-size:1.45rem;--uib-heading-large-level-size:2.4rem}:host([level="6"]){--uib-heading-level-size:1.45rem;--uib-heading-compact-level-size:1.22rem;--uib-heading-large-level-size:1.9rem}.heading{margin:0;color:var(--uib-heading-color,var(--uib-heading-headline-color,currentColor));font-size:var(--uib-heading-size,var(--uib-heading-level-size));line-height:var(--uib-heading-line-height,.95);letter-spacing:var(--uib-heading-letter-spacing,0);font-weight:var(--uib-heading-weight,900)}:host([size="compact"]) .heading{font-size:var(--uib-heading-size,var(--uib-heading-compact-level-size))}:host([size="large"]) .heading{font-size:var(--uib-heading-size,var(--uib-heading-large-level-size))}:host([align="center"]){text-align:center}:host([align="end"]){text-align:end}
`;
  function safeLevel(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 6 ? parsed : 1;
  }
  var UibHeading = class extends HTMLElement {
    static get observedAttributes() {
      return ["text", "heading", "level", "size", "align"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      this.render();
    }
    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }
    render() {
      const text = this.getAttribute("text") || this.getAttribute("heading") || "";
      const level = safeLevel(this.getAttribute("level"));
      const tag = `h${level}`;
      this.shadowRoot.innerHTML = `<style> ` + styles + ` </style><` + tag + ` class="heading" part="heading"><slot>` + escapeHtml(text) + `</slot></` + tag + `>`;
    }
  };
  defineUiBaseElement("uib-heading", UibHeading);

  // node_modules/@ui-base/ui/src/actions/uib-action-button.js
  var FALSE_VALUES2 = /* @__PURE__ */ new Set(["false", "0", "no", "off"]);
  var styles2 = `
:host{display:inline-flex;font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)}*,*::before,*::after{box-sizing:border-box}.button{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;min-height:var(--uib-action-min-height,2.9rem);padding:var(--uib-action-padding,.78rem 1.08rem);border:1px solid var(--uib-action-border,rgba(19,41,75,.18));border-radius:var(--uib-action-radius,999px);background:var(--uib-action-bg,#fff);color:var(--uib-action-color,var(--uib-color-ink,#13294b));box-shadow:var(--uib-action-shadow,0 12px 24px rgba(10,31,68,.1));cursor:pointer;font:inherit;font-weight:var(--uib-action-font-weight,900);line-height:1.1;text-decoration:none;transition:transform 140ms ease,box-shadow 140ms ease,background-color 140ms ease,border-color 140ms ease,color 140ms ease}.button:hover:not([aria-disabled="true"]){transform:translateY(-1px);box-shadow:var(--uib-action-shadow-hover,0 16px 30px rgba(10,31,68,.14))}.button:focus-visible{outline:none;box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25)),var(--uib-action-shadow,0 12px 24px rgba(10,31,68,.1))}.button[aria-disabled="true"]{cursor:not-allowed;opacity:.55;transform:none}.button--primary{--uib-action-bg:var(--uib-color-primary,#174a8b);--uib-action-color:var(--uib-color-primary-contrast,#fff);--uib-action-border:var(--uib-color-primary,#174a8b)}.button--secondary{--uib-action-bg:var(--uib-color-surface,#fff);--uib-action-color:var(--uib-color-ink,#13294b);--uib-action-border:var(--uib-color-border-strong,#aab8cc)}.button--tertiary{--uib-action-bg:transparent;--uib-action-shadow:none;--uib-action-border:transparent;--uib-action-color:var(--uib-color-primary,#174a8b)}.button--destructive{--uib-action-bg:var(--uib-color-danger,#b4232a);--uib-action-color:#fff;--uib-action-border:var(--uib-color-danger,#b4232a)}.icon{display:inline-grid;place-items:center;min-width:1em}.label{overflow-wrap:anywhere}
`;
  function boolAttribute(element, name, fallback = false) {
    if (!element.hasAttribute(name)) return fallback;
    const value = element.getAttribute(name);
    if (value === "") return true;
    return !FALSE_VALUES2.has(String(value).trim().toLowerCase());
  }
  function safeHref(value) {
    const href = String(value ?? "").trim();
    if (!href || /[\u0000-\u0020\u007f\\]/.test(href) || href.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(href) && !/^(https?|mailto|tel):/i.test(href)) return "";
    return href;
  }
  var UibActionButton = class extends HTMLElement {
    static get observedAttributes() {
      return ["label", "href", "action", "action-token", "variant", "kind", "disabled", "target", "rel", "icon"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      this.render();
    }
    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }
    get label() {
      return this.getAttribute("label") || "";
    }
    set label(value) {
      setOrRemoveAttribute(this, "label", value);
    }
    get href() {
      return this.getAttribute("href") || "";
    }
    set href(value) {
      setOrRemoveAttribute(this, "href", value);
    }
    get action() {
      return this.getAttribute("action") || this.getAttribute("action-token") || "";
    }
    set action(value) {
      setOrRemoveAttribute(this, "action", value);
    }
    get disabled() {
      return boolAttribute(this, "disabled", false);
    }
    set disabled(value) {
      this.toggleAttribute("disabled", Boolean(value));
    }
    emitClick(event) {
      if (this.disabled) {
        event.preventDefault();
        return;
      }
      const detail = { kind: this.getAttribute("kind") || "", variant: this.getAttribute("variant") || "secondary", label: this.label || this.textContent.trim(), href: safeHref(this.href), action: this.action, actionToken: this.action, disabled: this.disabled, hasHref: Boolean(safeHref(this.href)), originalEvent: event };
      const allowed = this.dispatchEvent(new CustomEvent("uib-action-button-click", { bubbles: true, composed: true, cancelable: true, detail }));
      this.dispatchEvent(new CustomEvent("uib-action", { bubbles: true, composed: true, detail }));
      if (this.disabled || !allowed) event.preventDefault();
    }
    render() {
      const label = this.label || this.textContent.trim() || "Action";
      const href = safeHref(this.href);
      const variant = this.getAttribute("variant") || "secondary";
      const icon = this.getAttribute("icon") || "";
      const target = this.getAttribute("target") || "";
      const rel = this.getAttribute("rel") || (target === "_blank" ? "noopener noreferrer" : "");
      const className = `button button--${escapeHtml(variant)}`;
      const disabled = this.disabled;
      const commonAttrs = `class="${className}" part="button" aria-disabled="${disabled ? "true" : "false"}"`;
      const contents = (icon ? `<span class="icon" aria-hidden="true">${escapeHtml(icon)}</span>` : "") + `<span class="label"><slot>` + escapeHtml(label) + `</slot></span>`;
      this.shadowRoot.innerHTML = `<style> ` + styles2 + ` </style> ` + (href ? `<a ${commonAttrs} href="${escapeHtml(href)}" ${target ? `target="${escapeHtml(target)}"` : ""} ${rel ? `rel="${escapeHtml(rel)}"` : ""}>
            ${contents}
          </a>` : `<button ${commonAttrs} type="button" ${disabled ? "disabled" : ""}>
            ${contents}
          </button>`) + ` `;
      this.shadowRoot.querySelector("a,button")?.addEventListener("click", (event) => this.emitClick(event));
    }
  };
  defineUiBaseElement("uib-action-button", UibActionButton);

  // node_modules/@ui-base/ui/src/layout/splitter-controls.js
  function installSplitterControls(host, baseStyles2, preferredSize) {
    const rows = host.getAttribute("orientation") === "horizontal";
    const end = host.getAttribute("resize-pane") === "end";
    const pane = end ? "end" : "start";
    const collapsed = host.hasAttribute(pane + "-collapsed");
    const read = (name, fallback) => {
      const value = host.getAttribute(name);
      const number = Number(value);
      return value !== null && value.trim() && Number.isFinite(number) && number >= 0 ? number : fallback;
    };
    const initial = read(pane + "-size", 250);
    let preferred = preferredSize?.initial === initial && (preferredSize.pane ?? "start") === pane && Number.isFinite(preferredSize.size) && preferredSize.size >= 0 ? preferredSize.size : initial;
    const minimumSize = read("min-" + pane, 100);
    const remainingMinimum = read(end ? "min-start" : "min-end", 100);
    const maximumSize = Math.max(minimumSize, read("max-" + pane, 600));
    const collapsedSize = read("collapsed-size", 44);
    const gutter = 12;
    host.shadowRoot.innerHTML = `<style>${baseStyles2}
    .split{display:grid;grid-template-columns:minmax(0,var(--pane-size)) ${gutter}px minmax(0,1fr);min-width:0}
    .rows{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,var(--pane-size)) ${gutter}px minmax(0,1fr)}
    .pane{min-width:0;min-height:0;overflow:auto}
    .collapsed{grid-template-columns:minmax(0,var(--pane-size)) minmax(0,1fr)}
    .rows.collapsed{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,var(--pane-size)) minmax(0,1fr)}
    .end{grid-template-columns:minmax(0,1fr) ${gutter}px minmax(0,var(--pane-size))}
    .rows.end{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) ${gutter}px minmax(0,var(--pane-size))}
    .end.collapsed{grid-template-columns:minmax(0,1fr) minmax(0,var(--pane-size))}
    .rows.end.collapsed{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) minmax(0,var(--pane-size))}
    .stacked{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto}
    .separator{touch-action:none;cursor:col-resize;display:grid;place-items:center}
    .rows .separator{cursor:row-resize}
    .separator[hidden]{display:none}
    .separator::before{content:'';display:block;width:3px;height:100%;background:var(--uib-color-border-strong,#aab8cc)}
    .rows .separator::before{width:100%;height:3px}
    .separator:hover::before,.separator:focus-visible::before{background:var(--uib-color-ink,#13294b)}
    .separator:focus-visible{outline:2px solid var(--uib-color-ink,#13294b);outline-offset:-2px}
    </style><div class="split" part="base">
    <section class="pane" part="pane-start" id="split-start"><slot name="start"></slot></section>
    <div class="separator" part="separator" role="separator" tabindex="0" aria-controls="split-${pane}"></div>
    <section class="pane" part="pane-end" id="split-end"><slot name="end"></slot><slot></slot></section></div>`;
    const layout = host.shadowRoot.querySelector(".split");
    const divider = layout.querySelector(".separator");
    layout.classList.toggle("rows", rows);
    layout.classList.toggle("end", end);
    layout.classList.toggle("collapsed", collapsed);
    divider.setAttribute("aria-orientation", rows ? "horizontal" : "vertical");
    divider.setAttribute("aria-label", host.getAttribute("separator-label") || "Resize " + pane + " panel");
    let current = preferred, limit = maximumSize, drag, frame;
    function render(candidate = preferred) {
      const rect = host.getBoundingClientRect();
      const available = rows ? Math.max(0, (host.ownerDocument.defaultView?.innerHeight ?? 0) - Math.max(0, rect.top)) : rect.width;
      const stacked = !rows && !collapsed && available > 0 && available < minimumSize + remainingMinimum + gutter;
      limit = Math.min(maximumSize, available > 0 ? Math.max(0, available - remainingMinimum - gutter) : maximumSize);
      const minimum = Math.min(minimumSize, limit);
      current = Math.round(Math.max(minimum, Math.min(limit, candidate)));
      layout.style.setProperty("--pane-size", (collapsed ? collapsedSize : current) + "px");
      layout.classList.toggle("stacked", stacked);
      divider.hidden = stacked || collapsed;
      divider.setAttribute("aria-valuemin", String(Math.round(minimum)));
      divider.setAttribute("aria-valuemax", String(Math.round(limit)));
      divider.setAttribute("aria-valuenow", String(current));
    }
    function setSize(value) {
      if (!Number.isFinite(value)) return;
      preferred = Math.max(Math.min(minimumSize, limit), Math.min(limit, value));
      host.preferredSize = { initial, size: preferred, pane };
      render();
    }
    const inlineSign = () => !rows && host.ownerDocument.defaultView.getComputedStyle(host).direction === "rtl" ? -1 : 1;
    const sign = () => inlineSign() * (end ? -1 : 1);
    const coordinate = (event) => rows ? event.clientY : event.clientX;
    const view = host.ownerDocument.defaultView;
    const minimumMovement = 3;
    const proposal = (interaction, coord) => {
      const movement = coord - interaction.origin;
      if (Number.isFinite(movement) && Math.abs(movement) >= minimumMovement) interaction.moved = true;
      return interaction.moved && Number.isFinite(movement) ? interaction.size + movement * sign() : void 0;
    };
    const endDrag = (coord, commit = false) => {
      if (!drag) return;
      const active = drag;
      drag = void 0;
      if (frame !== void 0) view.cancelAnimationFrame(frame);
      frame = void 0;
      if (divider.hasPointerCapture(active.id)) divider.releasePointerCapture(active.id);
      const value = commit ? proposal(active, coord) : void 0;
      if (value === void 0 || divider.hidden) render();
      else setSize(value);
    };
    divider.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag || divider.hidden || !Number.isFinite(coordinate(event))) return;
      divider.focus({ preventScroll: true });
      try {
        divider.setPointerCapture(event.pointerId);
      } catch {
        return;
      }
      drag = { id: event.pointerId, origin: coordinate(event), latest: coordinate(event), size: current, moved: false };
      event.preventDefault();
    });
    divider.addEventListener("pointermove", (event) => {
      if (event.pointerId !== drag?.id) return;
      drag.latest = coordinate(event);
      frame ??= view.requestAnimationFrame(() => {
        frame = void 0;
        if (drag) render(proposal(drag, drag.latest));
      });
    });
    divider.addEventListener("pointerup", (event) => {
      if (event.pointerId === drag?.id) endDrag(coordinate(event), true);
    });
    for (const type of ["pointercancel", "lostpointercapture"]) divider.addEventListener(type, (event) => {
      if (event.pointerId === drag?.id) endDrag();
    });
    divider.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && drag) {
        endDrag();
        event.preventDefault();
        return;
      }
      if (drag || divider.hidden) return;
      const step = event.shiftKey ? 32 : 8;
      const delta = rows ? { ArrowUp: -step * sign(), ArrowDown: step * sign() } : { ArrowLeft: -step * sign(), ArrowRight: step * sign() };
      if (event.key === "Home") setSize(minimumSize);
      else if (event.key === "End") setSize(limit);
      else if (Object.hasOwn(delta, event.key)) setSize(current + delta[event.key]);
      else return;
      event.preventDefault();
    });
    const Observer = view.ResizeObserver;
    const onResize = () => render(drag ? proposal(drag, drag.latest) : void 0);
    let resizeFrame;
    const observer = Observer && new Observer(() => {
      resizeFrame ??= view.requestAnimationFrame(() => {
        resizeFrame = void 0;
        onResize();
      });
    });
    observer?.observe(host);
    view.addEventListener("resize", onResize);
    render();
    return {
      reset() {
        endDrag();
        preferred = initial;
        host.preferredSize = void 0;
        render();
      },
      dispose() {
        endDrag();
        observer?.disconnect();
        if (resizeFrame !== void 0) view.cancelAnimationFrame(resizeFrame);
        view.removeEventListener("resize", onResize);
      }
    };
  }

  // node_modules/@ui-base/icons/src/icon-registry.js
  var icons = /* @__PURE__ */ new Map();
  function registerMtIcon(name, svg) {
    const normalized = String(name || "").trim().toLowerCase();
    if (!normalized) throw new Error("Icon name is required.");
    icons.set(normalized, String(svg || ""));
  }
  function getMtIcon(name) {
    return icons.get(String(name || "").trim().toLowerCase()) || "";
  }
  registerMtIcon("help", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 17a1.15 1.15 0 1 1 0-2.3 1.15 1.15 0 0 1 0 2.3Zm1.1-5.1v.6h-2.1v-.8c0-1.4.8-2.1 1.6-2.7.7-.5 1.2-.9 1.2-1.7 0-.9-.7-1.5-1.8-1.5-1 0-1.7.5-2.3 1.3L8.2 7.9A4.4 4.4 0 0 1 12.1 6c2.4 0 4 1.4 4 3.3 0 1.8-1.1 2.6-2 3.2-.6.5-1 .8-1 1.4Z" fill="currentColor"/></svg>');
  registerMtIcon("info", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 10h2v8h-2v-8Zm0-4h2v2h-2V6Zm1-4a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z" fill="currentColor"/></svg>');
  registerMtIcon("menu", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16v2H4v-2Zm0 4.5h16v2H4v-2Zm0 4.5h16v2H4v-2Z" fill="currentColor"/></svg>');
  registerMtIcon("close", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6.4 5 12.6 12.6-1.4 1.4L5 6.4 6.4 5Zm12.6 1.4L6.4 19 5 17.6 17.6 5 19 6.4Z" fill="currentColor"/></svg>');
  registerMtIcon("chevron-down", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7.4 8.6 4.6 4.6 4.6-4.6L18 10l-6 6-6-6 1.4-1.4Z" fill="currentColor"/></svg>');
  registerMtIcon("check", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.2 16.6-4.1-4.1-1.4 1.4 5.5 5.5L20.3 8.3l-1.4-1.4-9.7 9.7Z" fill="currentColor"/></svg>');
  registerMtIcon("x", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6.4 5 12.6 12.6-1.4 1.4L5 6.4 6.4 5Zm12.6 1.4L6.4 19 5 17.6 17.6 5 19 6.4Z" fill="currentColor"/></svg>');
  registerMtIcon("calendar", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h2v3h6V2h2v3h3v17H4V5h3V2Zm13 8H6v10h14V10ZM6 8h14V7H6v1Z" fill="currentColor"/></svg>');
  registerMtIcon("warning", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 1.8 21h20.4L12 3Zm1 15h-2v-2h2v2Zm0-4h-2V9h2v5Z" fill="currentColor"/></svg>');
  registerMtIcon("external-link", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14V3ZM5 5h6v2H7v10h10v-4h2v6H5V5Z" fill="currentColor"/></svg>');

  // node_modules/@ui-base/icons/src/uib-icon.js
  var styles3 = `
:host{display:inline-flex;width:var(--uib-icon-size,1em);height:var(--uib-icon-size,1em);line-height:1;flex:0 0 auto}*,*::before,*::after{box-sizing:border-box}.uib-icon{display:inline-flex;width:100%;height:100%;align-items:center;justify-content:center}.uib-icon svg,.uib-icon img{width:100%;height:100%;display:block}.uib-icon img{object-fit:contain}
`;
  var UibIcon = class extends UibBaseElement {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "name", "src", "url", "size", "decorative"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      this.render();
    }
    get name() {
      return this.getAttribute("name") || "";
    }
    set name(value) {
      if (value === null || value === void 0) this.removeAttribute("name");
      else this.setAttribute("name", String(value));
    }
    get src() {
      return this.getAttribute("src") || this.getAttribute("url") || "";
    }
    set src(value) {
      if (value === null || value === void 0) this.removeAttribute("src");
      else this.setAttribute("src", String(value));
    }
    get decorative() {
      return this.hasAttribute("decorative") || !this.label && !this.ariaLabel && !this.titleText;
    }
    set decorative(value) {
      this.toggleAttribute("decorative", Boolean(value));
    }
    render() {
      const label = this.ariaLabel || this.label || this.titleText || this.name || "Icon";
      const aria = this.decorative ? 'aria-hidden="true"' : `role="img" aria-label="${escapeHtml(label)}"`;
      const size = this.getAttribute("size");
      const sizeStyle = size ? `:host{--uib-icon-size:${escapeHtml(size)}}` : "";
      const src = this.src;
      const body = src ? `<img src="` + escapeHtml(src) + `" alt="` + (this.decorative ? "" : escapeHtml(label)) + `">` : getMtIcon(this.name) || getMtIcon("info");
      this.shadowRoot.innerHTML = `<style> ` + styles3 + ` ` + sizeStyle + ` </style><span class="uib-icon" part="icon" ` + aria + `> ` + body + ` </span>`;
    }
  };
  defineUiBaseElement("uib-icon", UibIcon);

  // node_modules/@ui-base/ui/src/layout/index.js
  var baseStyles = `
:host{display:block;color:var(--uib-color-ink,#13294b);font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)}*,*::before,*::after{box-sizing:border-box}.placeholder{padding:.75rem;border:1px dashed var(--uib-color-border-strong,#aab8cc);border-radius:var(--uib-radius-md,.75rem);background:var(--uib-color-surface-soft,#f8fbff);color:var(--uib-color-muted,#53657f);font-size:var(--uib-font-size-sm,.875rem)}
`;
  var UibLayoutBase = class extends UibBaseElement {
    connectedCallback() {
      this.render();
    }
  };
  var UibStack = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "gap", "direction", "align", "justify"];
    }
    render() {
      const gap = this.getAttribute("gap") || "var(--uib-space-3,.75rem)";
      const direction = this.getAttribute("direction") || "column";
      const align = this.getAttribute("align") || "stretch";
      const justify = this.getAttribute("justify") || "start";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `.uib-stack{display:flex;flex-direction:` + escapeHtml(direction) + `;gap:` + escapeHtml(gap) + `;align-items:` + escapeHtml(align) + `;justify-content:` + escapeHtml(justify) + `}@media(max-width:520px){.uib-stack{flex-wrap:wrap}} </style><div class="uib-stack" part="base"><slot></slot></div>`;
    }
  };
  var UibGrid = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "columns", "min", "gap"];
    }
    render() {
      const columns = this.getAttribute("columns");
      const min = this.getAttribute("min") || "14rem";
      const gap = this.getAttribute("gap") || "var(--uib-space-4,1rem)";
      const template = columns ? `repeat(${Number(columns) || 1}, minmax(0, 1fr))` : `repeat(auto-fit, minmax(${min}, 1fr))`;
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `.uib-grid{display:grid;grid-template-columns:` + template + `;gap:` + escapeHtml(gap) + `}@media(max-width:520px){.uib-grid{grid-template-columns:1fr}} </style><div class="uib-grid" part="base"><slot></slot></div>`;
    }
  };
  var UibRow = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "gap", "align", "justify", "wrap"];
    }
    render() {
      const gap = this.getAttribute("gap") || "var(--uib-space-3,.75rem)";
      const align = this.getAttribute("align") || "center";
      const justify = this.getAttribute("justify") || "start";
      const wrap = this.hasAttribute("wrap") ? "wrap" : "nowrap";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `.uib-row{display:flex;flex-direction:row;gap:` + escapeHtml(gap) + `;align-items:` + escapeHtml(align) + `;justify-content:` + escapeHtml(justify) + `;flex-wrap:` + wrap + `}@media(max-width:420px){.uib-row{flex-wrap:wrap}} </style><div class="uib-row" part="base"><slot></slot></div>`;
    }
  };
  var UibColumn = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "gap", "align", "justify"];
    }
    render() {
      const gap = this.getAttribute("gap") || "var(--uib-space-3,.75rem)";
      const align = this.getAttribute("align") || "stretch";
      const justify = this.getAttribute("justify") || "start";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `.uib-column{display:flex;flex-direction:column;gap:` + escapeHtml(gap) + `;align-items:` + escapeHtml(align) + `;justify-content:` + escapeHtml(justify) + `} </style><div class="uib-column" part="base"><slot></slot></div>`;
    }
  };
  var UibSurfaceBase = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "heading", "variant", "density"];
    }
    surfaceName = "surface";
    defaultVariant = "outlined";
    connectedCallback() {
      this.render();
    }
    get heading() {
      return this.getAttribute("heading") || this.label || "";
    }
    get variant() {
      const value = (this.getAttribute("variant") || this.defaultVariant).toLowerCase();
      return ["outlined", "elevated", "flat"].includes(value) ? value : this.defaultVariant;
    }
    get density() {
      return this.getAttribute("density") === "compact" ? "compact" : "comfortable";
    }
    hasNamedSlot(name) {
      return Array.from(this.children).some((child) => child.getAttribute?.("slot") === name);
    }
    surfaceStyles(extra = "") {
      return `<style> ` + baseStyles + `.uib-surface{display:block;overflow:hidden;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-lg,1rem);background:var(--uib-color-surface,#fff);color:var(--uib-color-ink,#13294b);text-align:start;text-decoration:none}.uib-surface--elevated{box-shadow:var(--uib-shadow-sm,0 6px 18px rgba(10,31,68,.08))}.uib-surface--outlined{box-shadow:none}.uib-surface--flat{border-color:transparent;box-shadow:none}.uib-surface--disabled{cursor:not-allowed;opacity:.58}.uib-surface__header,.uib-surface__body,.uib-surface__footer,.uib-surface__actions{padding:var(--uib-space-4,1rem)}.uib-surface--compact .uib-surface__header,.uib-surface--compact .uib-surface__body,.uib-surface--compact .uib-surface__footer,.uib-surface--compact .uib-surface__actions{padding:var(--uib-space-3,.75rem)}.uib-surface__header{display:flex;gap:.75rem;align-items:center;justify-content:space-between;border-bottom:1px solid var(--uib-color-border,#d9e2f0);font-weight:850}.uib-surface__header[hidden],.uib-surface__footer[hidden],.uib-surface__actions[hidden],.uib-surface__media[hidden],.uib-surface__collapsible[hidden]{display:none!important}.uib-surface__footer{border-top:1px solid var(--uib-color-border,#d9e2f0);background:var(--uib-color-surface-soft,#f8fbff)}.uib-surface__actions{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;justify-content:flex-end;padding-bottom:0}.uib-surface:focus-visible{outline:none;box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25))} ` + extra + ` </style>`;
    }
    headerMarkup(headingId, visible = true, after = "") {
      const heading = this.heading;
      return `<div class="uib-surface__header" part="header" ` + (headingId ? `id="${headingId}"` : "") + (visible ? "" : " hidden") + `><slot name="header">` + escapeHtml(heading) + `</slot>` + after + `</div>`;
    }
    bodyMarkup(hidden = false) {
      return `<div class="uib-surface__body" part="body"` + (hidden ? " hidden" : "") + `><slot></slot></div>`;
    }
    footerMarkup(visible = true) {
      return `<div class="uib-surface__footer" part="footer"` + (visible ? "" : " hidden") + `><slot name="footer"></slot></div>`;
    }
    surfaceClasses(...names) {
      return [
        "uib-surface",
        `uib-${this.surfaceName}`,
        `uib-surface--${this.variant}`,
        `uib-surface--${this.density}`,
        this.disabled ? "uib-surface--disabled" : "",
        ...names
      ].filter(Boolean).join(" ");
    }
  };
  var UibPanel = class extends UibSurfaceBase {
    static get observedAttributes() {
      return [...super.observedAttributes, "collapsible", "open"];
    }
    surfaceName = "panel";
    defaultVariant = "outlined";
    get collapsible() {
      return this.hasAttribute("collapsible");
    }
    get open() {
      return !this.collapsible || this.hasAttribute("open");
    }
    set open(value) {
      this.toggleAttribute("open", Boolean(value));
    }
    toggle() {
      if (!this.collapsible || this.disabled) return;
      const oldValue = this.open;
      const restoreFocus = this.shadowRoot?.activeElement?.classList.contains("uib-panel__toggle") || this.contains(this.getRootNode().activeElement ?? this.ownerDocument.activeElement);
      this.open = !oldValue;
      if (restoreFocus) this.shadowRoot?.querySelector(".uib-panel__toggle")?.focus();
      this.emitValueChange("uib-panel-toggle", oldValue, this.open);
    }
    render() {
      const headingId = this.heading ? `${this.componentId}-heading` : "";
      const hasHeader = Boolean(this.heading) || this.hasNamedSlot("header") || this.hasNamedSlot("actions") || this.collapsible;
      const hasActions = this.hasNamedSlot("actions");
      const hasFooter = this.hasNamedSlot("footer");
      const open = this.open;
      const toggleButton = this.collapsible ? `<button class="uib-panel__toggle" part="toggle" type="button" aria-label="${escapeHtml(this.heading || this.label || "Panel")}" aria-controls="${this.componentId}-content" aria-expanded="${open ? "true" : "false"}" ${this.disabled ? "disabled" : ""}><span class="uib-panel__toggle-icon" aria-hidden="true">` + (open ? "-" : "+") + `</span></button>` : "";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = this.surfaceStyles(`.uib-panel .uib-surface__actions{margin-inline-start:auto;padding:0}.uib-panel__toggle{display:inline-grid;width:2rem;height:2rem;place-items:center;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-pill,999px);background:var(--uib-color-surface,#fff);color:var(--uib-color-ink,#13294b);cursor:pointer}.uib-panel__toggle:disabled{cursor:not-allowed}.uib-panel__toggle:focus-visible{outline:none;box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25))}.uib-panel__toggle-icon{font-size:1rem;font-weight:900;line-height:1}`) + `<section class="${this.surfaceClasses()}" part="base" ` + (headingId ? `aria-labelledby="${headingId}"` : "") + (this.disabled ? ' aria-disabled="true"' : "") + `>` + (hasHeader ? this.headerMarkup(headingId, true, `<div class="uib-surface__actions" part="actions"><slot name="actions"></slot></div>${toggleButton}`) : this.headerMarkup("", false)) + `<div id="${this.componentId}-content" class="uib-surface__collapsible" part="content"` + (open ? "" : " hidden") + `>` + (hasActions && !hasHeader ? `<div class="uib-surface__actions" part="actions"><slot name="actions"></slot></div>` : "") + this.bodyMarkup() + this.footerMarkup(hasFooter) + `</div></section>`;
      this.shadowRoot.querySelector(".uib-panel__toggle")?.addEventListener("click", () => this.toggle());
    }
  };
  var UibCard = class extends UibSurfaceBase {
    static get observedAttributes() {
      return [...super.observedAttributes, "href", "target", "rel", "action", "action-token", "interactive", "selectable", "selected"];
    }
    surfaceName = "card";
    defaultVariant = "elevated";
    connectedCallback() {
      super.connectedCallback();
      this._cardSlotObserver ||= new MutationObserver((records) => {
        if (records.some((record) => record.target === this || record.type === "attributes" && record.target.parentElement === this)) this._updateCardSlots();
      });
      this._cardSlotObserver.observe(this, { childList: true, attributes: true, attributeFilter: ["slot"], subtree: true });
    }
    disconnectedCallback() {
      this._cardSlotObserver?.disconnect();
    }
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue) return;
      if (name === "selected" && this.shadowRoot?.querySelector(".uib-card")) {
        const surface = this.shadowRoot.querySelector(".uib-card");
        surface.classList.toggle("uib-card--selected", this.selected);
        if (this.selectable) surface.setAttribute("aria-pressed", String(this.selected));
        return;
      }
      super.attributeChangedCallback(name, oldValue, newValue);
    }
    _updateCardSlots() {
      if (!this.shadowRoot) return;
      for (const name of ["media", "header", "footer"]) {
        const wrapper = this.shadowRoot.querySelector(`[part="${name}"]`);
        if (wrapper) wrapper.hidden = name === "header" ? !this.heading && !this.hasNamedSlot(name) : !this.hasNamedSlot(name);
      }
    }
    get href() {
      return this.getAttribute("href") || "";
    }
    get target() {
      return this.getAttribute("target") || "";
    }
    get rel() {
      return this.getAttribute("rel") || "";
    }
    get action() {
      return this.getAttribute("action") || "";
    }
    get actionToken() {
      return this.getAttribute("action-token") || "";
    }
    get interactive() {
      return this.hasAttribute("interactive") || Boolean(this.href || this.action || this.actionToken || this.selectable);
    }
    get selectable() {
      return this.hasAttribute("selectable");
    }
    get selected() {
      return this.hasAttribute("selected");
    }
    set selected(value) {
      this.toggleAttribute("selected", Boolean(value));
    }
    shouldIgnoreActivation(event, surface) {
      const interactiveSelector = 'a,button,input,select,textarea,summary,[role="button"],[role="link"],[contenteditable="true"]';
      for (const item of event?.composedPath?.() || []) {
        if (item === surface) return false;
        if (item instanceof HTMLElement && item.matches(interactiveSelector)) return true;
      }
      return false;
    }
    activate(event) {
      if (this.disabled) {
        event?.preventDefault?.();
        return;
      }
      const surface = this.shadowRoot?.querySelector(".uib-card");
      if (surface && this.shouldIgnoreActivation(event, surface)) return;
      const oldSelected = this.selected;
      if (this.selectable) {
        this.selected = !oldSelected;
        this.emitValueChange("uib-card-select", oldSelected, this.selected, { selected: this.selected });
      }
      if (this.action || this.actionToken) {
        const allowed = this.dispatchEvent(new CustomEvent("uib-card-action", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: {
            name: this.name,
            action: this.action,
            actionToken: this.actionToken,
            selected: this.selected
          }
        }));
        if (!allowed) event?.preventDefault?.();
      }
    }
    handleKeydown(event) {
      if (!this.interactive || this.href) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const surface = this.shadowRoot?.querySelector(".uib-card");
      if (surface && this.shouldIgnoreActivation(event, surface)) return;
      event.preventDefault();
      this.activate(event);
    }
    render() {
      const hadSurfaceFocus = Boolean(this.shadowRoot?.activeElement) && this.shadowRoot.activeElement === this.shadowRoot.querySelector(".uib-card");
      const headingId = this.heading ? `${this.componentId}-heading` : "";
      const hasHeader = Boolean(this.heading) || this.hasNamedSlot("header");
      const hasMedia = this.hasNamedSlot("media");
      const hasFooter = this.hasNamedSlot("footer");
      const tag = this.href ? "a" : "section";
      const href = tag === "a" ? ` href="${escapeHtml(this.href)}"` : "";
      const target = tag === "a" && this.target ? ` target="${escapeHtml(this.target)}"` : "";
      const rel = tag === "a" && this.rel ? ` rel="${escapeHtml(this.rel)}"` : "";
      const role = tag === "section" && this.interactive ? ' role="button"' : "";
      const tabIndex = this.interactive ? ` tabindex="${this.disabled ? "-1" : "0"}"` : "";
      const ariaPressed = this.selectable ? ` aria-pressed="${this.selected ? "true" : "false"}"` : "";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = this.surfaceStyles(`.uib-card{width:100%;font:inherit}.uib-card--interactive{cursor:pointer}.uib-card--selected{border-color:var(--uib-color-primary,#174a8b);box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.18))}.uib-card__media{display:block;overflow:hidden;background:var(--uib-color-surface-soft,#f8fbff)}.uib-card__media::slotted(img),.uib-card__media::slotted(video),.uib-card__media::slotted(uib-media){display:block;width:100%}`) + `<${tag} class="${this.surfaceClasses(this.interactive ? "uib-card--interactive" : "", this.selected ? "uib-card--selected" : "")}" part="base" ` + (this.ariaLabel ? `aria-label="${escapeHtml(this.ariaLabel)}"` : headingId ? `aria-labelledby="${headingId}"` : "") + (this.ariaDescribedBy ? ` aria-describedby="${escapeHtml(this.ariaDescribedBy)}"` : "") + (this.disabled ? ' aria-disabled="true"' : "") + ariaPressed + role + href + target + rel + tabIndex + `><div class="uib-card__media" part="media"` + (hasMedia ? "" : " hidden") + `><slot name="media"></slot></div>` + this.headerMarkup(headingId, hasHeader) + this.bodyMarkup() + this.footerMarkup(hasFooter) + `</${tag}>`;
      const surface = this.shadowRoot.querySelector(".uib-card");
      surface?.addEventListener("click", (event) => this.activate(event));
      surface?.addEventListener("keydown", (event) => this.handleKeydown(event));
      if (hadSurfaceFocus && this.interactive && !this.disabled) surface?.focus({ preventScroll: true });
    }
  };
  var UibDialog = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "open", "heading", "no-backdrop-dismiss"];
    }
    get open() {
      return this.hasAttribute("open");
    }
    set open(value) {
      this.toggleAttribute("open", Boolean(value));
    }
    get returnValue() {
      return this._dialog?.returnValue ?? "";
    }
    show() {
      this.open = true;
    }
    showModal() {
      this.show();
    }
    close(returnValue) {
      if (!this._dialog?.open) {
        this.open = false;
        this.emitValueChange("uib-dialog-close", true, false);
        return;
      }
      this._dialog.close(returnValue);
      this.finishClose(true);
    }
    finishClose(notify) {
      if (!this._active) return;
      this._active = false;
      this.open = false;
      if (notify) {
        this.emitValueChange("uib-dialog-close", true, false);
        this.dispatchEvent(new Event("close"));
      }
    }
    disconnectedCallback() {
      this._active = false;
      this._dialog?.close();
    }
    render() {
      const heading = this.label || this.getAttribute("heading") || "Dialog";
      const headingId = `${this.componentId}-heading`;
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      if (!this._dialog) this.shadowRoot.innerHTML = `<style> ` + baseStyles + `:host{display:contents}.uib-dialog{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;color:inherit;font:inherit;display:grid;place-items:center;padding:1rem;background:rgba(6,21,40,.48)}.uib-dialog:not([open]){display:none}.uib-dialog::backdrop{background:transparent}.uib-dialog__panel{width:min(42rem,100%);max-height:calc(100vh - 2rem);overflow:auto;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-lg,1rem);background:var(--uib-color-surface,#fff);box-shadow:var(--uib-shadow-lg,0 24px 70px rgba(10,31,68,.14))}.uib-dialog__header{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1rem;border-bottom:1px solid var(--uib-color-border,#d9e2f0);font-weight:850}.uib-dialog__body{padding:1rem}.uib-dialog__footer{padding:1rem;border-top:1px solid var(--uib-color-border,#d9e2f0);background:var(--uib-color-surface-soft,#f8fbff)}button{border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-pill,999px);background:var(--uib-color-surface,#fff);padding:.45rem .65rem;cursor:pointer} </style><dialog class="uib-dialog" part="backdrop" aria-modal="true" aria-labelledby="` + headingId + `"><section class="uib-dialog__panel" part="panel"><div class="uib-dialog__header" part="header"><span id="` + headingId + `"><slot name="header">` + escapeHtml(heading) + `</slot></span><button type="button" part="close-button" aria-label="Close"><uib-icon name="close" decorative></uib-icon></button></div><div class="uib-dialog__body" part="body"><slot></slot></div><div class="uib-dialog__footer" part="footer"><slot name="footer"></slot></div></section></dialog>`;
      if (!this._dialog) {
        this._dialog = this.shadowRoot.querySelector("dialog");
        this.shadowRoot.querySelector("button").addEventListener("click", () => this.close());
        this._dialog.addEventListener("click", (event) => {
          if (event.target === event.currentTarget && !this.hasAttribute("no-backdrop-dismiss")) this.close();
        });
        this._dialog.addEventListener("cancel", (event) => {
          event.stopPropagation();
          if (!this.dispatchEvent(new Event("cancel", { cancelable: true }))) event.preventDefault();
        });
        this._dialog.addEventListener("close", () => {
          if (!this._dialog.open) this.finishClose(true);
        });
      }
      this.shadowRoot.querySelector('slot[name="header"]').textContent = heading;
      this.shadowRoot.querySelector(".uib-dialog__header span").id = headingId;
      if (this.ariaLabel) {
        this._dialog.setAttribute("aria-label", this.ariaLabel);
        this._dialog.removeAttribute("aria-labelledby");
      } else {
        this._dialog.removeAttribute("aria-label");
        this._dialog.setAttribute("aria-labelledby", headingId);
      }
      if (!this.isConnected) return;
      if (this.open && !this._dialog.open) {
        this._dialog.showModal();
        this._active = true;
      } else if (!this.open && this._dialog.open) {
        this._active = false;
        this._dialog.close();
      }
    }
  };
  var UibAccordion = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "open", "heading"];
    }
    render() {
      const heading = this.label || this.getAttribute("heading") || "Accordion";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `details{border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-lg,1rem);background:var(--uib-color-surface,#fff);overflow:hidden}summary{cursor:pointer;padding:1rem;font-weight:850}summary:focus-visible{outline:none;box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25))}.uib-accordion__body{padding:0 1rem 1rem} </style><details part="base" ` + (this.hasAttribute("open") ? "open" : "") + `><summary part="summary"><slot name="summary">` + escapeHtml(heading) + `</slot></summary><div class="uib-accordion__body" part="body"><slot></slot></div></details>`;
      this.shadowRoot.querySelector("details")?.addEventListener("toggle", (event) => {
        const open = event.currentTarget.open;
        this.toggleAttribute("open", open);
        this.emitMtEvent("uib-accordion-toggle", { name: this.name, oldValue: !open, newValue: open });
      });
    }
  };
  var UibTab = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "selected", "aria-selected", "aria-disabled"];
    }
    get disabled() {
      return this.hasAttribute("disabled") || this.getAttribute("aria-disabled") === "true";
    }
    set disabled(value) {
      this.toggleAttribute("disabled", Boolean(value));
    }
    render() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `:host{display:inline-flex;align-items:center;justify-content:center;min-height:2.3rem;min-width:2.75rem;padding:.55rem .78rem;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-pill,999px);background:var(--uib-color-surface,#fff);color:var(--uib-color-ink,#13294b);font:inherit;font-weight:850;line-height:1.2;cursor:pointer;user-select:none;outline:none}:host(:focus-visible){box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25))}:host([selected]),:host([aria-selected="true"]){border-color:var(--uib-color-primary,#174a8b);background:var(--uib-color-primary,#174a8b);color:var(--uib-color-primary-contrast,#fff)}:host([disabled]),:host([aria-disabled="true"]){cursor:not-allowed;opacity:.58}::slotted(*){pointer-events:none} </style><slot></slot>`;
    }
  };
  var UibTabPanel = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "selected"];
    }
    render() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `:host{display:block;padding:1rem;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-lg,1rem);background:var(--uib-color-surface,#fff)}:host([hidden]){display:none!important} </style><slot></slot>`;
    }
  };
  var UibTabs = class extends UibLayoutBase {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "selected", "orientation"];
    }
    constructor() {
      super();
      this._reflectingSelected = false;
      this._pendingSelected = null;
      this._syncing = false;
      this._observer = null;
      this._boundClick = (event) => this._handleClick(event);
      this._boundKeydown = (event) => this._handleKeydown(event);
    }
    get selected() {
      return this.getAttribute("selected") || "";
    }
    set selected(value) {
      if (value === null || value === void 0 || value === "") this.removeAttribute("selected");
      else this.setAttribute("selected", String(value));
    }
    get orientation() {
      return this.getAttribute("orientation") === "vertical" ? "vertical" : "horizontal";
    }
    set orientation(value) {
      if (value === "vertical") this.setAttribute("orientation", "vertical");
      else this.setAttribute("orientation", "horizontal");
    }
    connectedCallback() {
      this.render();
      this._connectObserver();
      this._syncTabs({ emit: false });
    }
    disconnectedCallback() {
      this._observer?.disconnect();
      this._observer = null;
      this.removeEventListener("click", this._boundClick);
      this.removeEventListener("keydown", this._boundKeydown);
    }
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue) return;
      if (name === "selected" && !this._reflectingSelected) this._pendingSelected = newValue;
      if (this.isConnected) {
        this.render();
        this._syncTabs({ emit: false });
      }
    }
    render() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `:host{display:block}.uib-tabs{display:grid;gap:.75rem}.uib-tabs--vertical{grid-template-columns:max-content minmax(0,1fr);align-items:start}.uib-tabs__list{display:flex;gap:.35rem;flex-wrap:wrap}.uib-tabs--vertical .uib-tabs__list{flex-direction:column;align-items:stretch}.uib-tabs__panels{min-width:0}@media(max-width:640px){.uib-tabs--vertical{grid-template-columns:1fr}.uib-tabs--vertical .uib-tabs__list{flex-direction:row;align-items:center}} </style><div class="uib-tabs uib-tabs--` + escapeHtml(this.orientation) + `" part="base"><div class="uib-tabs__list" part="tablist" role="tablist" aria-orientation="` + escapeHtml(this.orientation) + `"><slot name="tab"></slot></div><div class="uib-tabs__panels" part="panels"><slot name="panel"></slot></div></div>`;
      this.removeEventListener("click", this._boundClick);
      this.removeEventListener("keydown", this._boundKeydown);
      this.addEventListener("click", this._boundClick);
      this.addEventListener("keydown", this._boundKeydown);
    }
    _connectObserver() {
      this._observer?.disconnect();
      this._observer = new MutationObserver(() => this._syncTabs({ emit: false }));
      this._observer.observe(this, {
        childList: true,
        attributes: true,
        subtree: true,
        attributeFilter: ["disabled", "aria-disabled"]
      });
    }
    _tabs() {
      return Array.from(this.children).filter((child) => child.localName === "uib-tab");
    }
    _panels() {
      return Array.from(this.children).filter((child) => child.localName === "uib-tab-panel");
    }
    _isDisabled(tab) {
      return tab.hasAttribute("disabled") || tab.getAttribute("aria-disabled") === "true";
    }
    _setManagedAttribute(element, name, value) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    }
    _parseSelected() {
      const value = this._pendingSelected ?? this.getAttribute("selected");
      if (value === null || value === void 0 || value === "") return null;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
    }
    _firstEnabledIndex(tabs) {
      return tabs.findIndex((tab) => !this._isDisabled(tab));
    }
    _lastEnabledIndex(tabs) {
      for (let index = tabs.length - 1; index >= 0; index -= 1) {
        if (!this._isDisabled(tabs[index])) return index;
      }
      return -1;
    }
    _normalizeSelected(tabs) {
      const requested = this._parseSelected();
      if (requested !== null && tabs[requested] && !this._isDisabled(tabs[requested])) return requested;
      return this._firstEnabledIndex(tabs);
    }
    _reflectSelected(index) {
      this._reflectingSelected = true;
      if (index >= 0) this.setAttribute("selected", String(index));
      else this.removeAttribute("selected");
      this._reflectingSelected = false;
      this._pendingSelected = null;
    }
    _syncTabs({ emit = false, oldValue = null } = {}) {
      if (this._syncing) return;
      this._syncing = true;
      const tabs = this._tabs();
      const panels = this._panels();
      const selectedIndex = this._normalizeSelected(tabs);
      tabs.forEach((tab, index) => {
        const selected = index === selectedIndex;
        const disabled = this._isDisabled(tab);
        const panel = panels[index];
        const tabId = tab.id || `${this.componentId}-tab-${index}`;
        const panelId = panel?.id || `${this.componentId}-panel-${index}`;
        if (!tab.id) tab.id = tabId;
        tab.slot = "tab";
        this._setManagedAttribute(tab, "role", "tab");
        this._setManagedAttribute(tab, "aria-selected", selected ? "true" : "false");
        this._setManagedAttribute(tab, "aria-disabled", disabled ? "true" : "false");
        if (panel) this._setManagedAttribute(tab, "aria-controls", panelId);
        else tab.removeAttribute("aria-controls");
        tab.toggleAttribute("selected", selected);
        tab.tabIndex = selected || selectedIndex < 0 && index === 0 ? 0 : -1;
      });
      panels.forEach((panel, index) => {
        const selected = index === selectedIndex;
        const tab = tabs[index];
        const tabId = tab?.id || `${this.componentId}-tab-${index}`;
        const panelId = panel.id || `${this.componentId}-panel-${index}`;
        if (!panel.id) panel.id = panelId;
        panel.slot = "panel";
        this._setManagedAttribute(panel, "role", "tabpanel");
        if (tab) this._setManagedAttribute(panel, "aria-labelledby", tabId);
        else panel.removeAttribute("aria-labelledby");
        panel.toggleAttribute("hidden", !selected);
        panel.toggleAttribute("selected", selected);
        panel.tabIndex = selected ? 0 : -1;
      });
      this._reflectSelected(selectedIndex);
      this._syncing = false;
      const newValue = selectedIndex >= 0 ? selectedIndex : null;
      if (emit && oldValue !== newValue) this.emitValueChange("uib-tabs-change", oldValue, newValue);
    }
    _selectIndex(index, { emit = true, focus = true } = {}) {
      const tabs = this._tabs();
      if (!tabs[index] || this._isDisabled(tabs[index])) {
        if (focus && tabs[index]) tabs[index].focus();
        return;
      }
      const oldValue = this._normalizeSelected(tabs);
      this._pendingSelected = String(index);
      this._syncTabs({ emit, oldValue: oldValue >= 0 ? oldValue : null });
      if (focus) tabs[index]?.focus();
    }
    _handleClick(event) {
      const tab = event.target.closest?.("uib-tab");
      if (!tab || tab.parentElement !== this) return;
      const index = this._tabs().indexOf(tab);
      this._selectIndex(index, { emit: true, focus: true });
    }
    _handleKeydown(event) {
      const currentTab = event.target.closest?.("uib-tab");
      if (!currentTab || currentTab.parentElement !== this) return;
      const tabs = this._tabs();
      const currentIndex = tabs.indexOf(currentTab);
      if (currentIndex < 0) return;
      const nextKey = this.orientation === "vertical" ? "ArrowDown" : "ArrowRight";
      const previousKey = this.orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
      if (event.key === nextKey || event.key === previousKey) {
        event.preventDefault();
        const direction = event.key === nextKey ? 1 : -1;
        const nextIndex = (currentIndex + direction + tabs.length) % tabs.length;
        tabs[nextIndex]?.focus();
        if (!this._isDisabled(tabs[nextIndex])) this._selectIndex(nextIndex, { emit: true, focus: false });
      } else if (event.key === "Home") {
        event.preventDefault();
        this._selectIndex(this._firstEnabledIndex(tabs), { emit: true, focus: true });
      } else if (event.key === "End") {
        event.preventDefault();
        this._selectIndex(this._lastEnabledIndex(tabs), { emit: true, focus: true });
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this._selectIndex(currentIndex, { emit: true, focus: true });
      }
    }
  };
  var UibSplitter = class extends UibLayoutBase {
    static get observedAttributes() {
      return [
        ...UibBaseElement.commonAttributes,
        "position",
        "resizable",
        "orientation",
        "resize-pane",
        "start-size",
        "min-start",
        "max-start",
        "start-collapsed",
        "end-size",
        "min-end",
        "max-end",
        "end-collapsed",
        "collapsed-size",
        "separator-label"
      ];
    }
    resetPaneSize() {
      this.resizeControls?.reset();
    }
    disconnectedCallback() {
      this.resizeControls?.dispose();
    }
    render() {
      this.resizeControls?.dispose();
      const position = this.getAttribute("position") || "1fr 1fr";
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      if (this.hasAttribute("resizable")) {
        this.resizeControls = installSplitterControls(this, baseStyles, this.preferredSize);
        return;
      }
      this.shadowRoot.innerHTML = `<style> ` + baseStyles + `.uib-splitter{display:grid;grid-template-columns:` + escapeHtml(position) + `;gap:var(--uib-space-4,1rem)}.uib-splitter__pane{min-width:0;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-lg,1rem);background:var(--uib-color-surface,#fff);padding:1rem}@media(max-width:700px){.uib-splitter{grid-template-columns:1fr}} </style><div class="uib-splitter" part="base"><section class="uib-splitter__pane" part="pane-start"><slot name="start"></slot></section><section class="uib-splitter__pane" part="pane-end"><slot name="end"></slot><slot></slot></section></div>`;
    }
  };
  defineUiBaseElement("uib-stack", UibStack);
  defineUiBaseElement("uib-grid", UibGrid);
  defineUiBaseElement("uib-row", UibRow);
  defineUiBaseElement("uib-column", UibColumn);
  defineUiBaseElement("uib-panel", UibPanel);
  defineUiBaseElement("uib-card", UibCard);
  defineUiBaseElement("uib-dialog", UibDialog);
  defineUiBaseElement("uib-accordion", UibAccordion);
  defineUiBaseElement("uib-tab", UibTab);
  defineUiBaseElement("uib-tab-panel", UibTabPanel);
  defineUiBaseElement("uib-tabs", UibTabs);
  defineUiBaseElement("uib-splitter", UibSplitter);

  // node_modules/@ui-base/ui/src/help/uib-help.js
  var styles4 = `
:host{display:inline-flex;color:var(--uib-help-color,var(--uib-color-primary,#174a8b));font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);line-height:1.35}*,*::before,*::after{box-sizing:border-box}.uib-help{position:relative;display:inline-flex;align-items:center}.uib-help__button{display:inline-flex;align-items:center;justify-content:center;width:1.35rem;height:1.35rem;min-width:1.35rem;border:1px solid var(--uib-help-border,var(--uib-color-border-strong,#aab8cc));border-radius:var(--uib-radius-pill,999px);background:var(--uib-help-background,var(--uib-color-surface,#fff));color:var(--uib-help-color,var(--uib-color-primary,#174a8b));cursor:help;padding:0}.uib-help__button:focus-visible{outline:none;box-shadow:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25))}.uib-help__tooltip{position:absolute;z-index:var(--uib-z-index-tooltip,1200);inset-block-start:calc(100% + .45rem);inset-inline-start:50%;transform:translateX(-50%);width:max-content;max-width:min(22rem,calc(100vw - 2rem));padding:.65rem .75rem;border:1px solid var(--uib-color-border,#d9e2f0);border-radius:var(--uib-radius-md,.75rem);background:var(--uib-color-ink,#13294b);color:var(--uib-color-primary-contrast,#fff);box-shadow:var(--uib-shadow-md,0 14px 40px rgba(10,31,68,.1));font-size:var(--uib-font-size-sm,.875rem);line-height:1.45}.uib-help__tooltip[hidden]{display:none}.uib-help--inline{display:inline-flex;max-width:100%;color:var(--uib-help-inline-color,var(--uib-color-muted,#53657f));font-size:var(--uib-font-size-sm,.875rem)}.uib-help__inline{display:inline-flex;gap:.35rem;align-items:flex-start;line-height:1.45}.uib-help__inline uib-icon{margin-top:.1rem}@media(max-width:420px){.uib-help__tooltip{inset-inline-start:auto;inset-inline-end:0;transform:none;max-width:calc(100vw - 2rem)}}
`;
  var UibHelp = class extends UibBaseElement {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "text", "mode", "open", "label"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._boundEscape = (event) => {
        if (event.key === "Escape") this.open = false;
      };
    }
    connectedCallback() {
      this.render();
      document.addEventListener("keydown", this._boundEscape);
    }
    disconnectedCallback() {
      document.removeEventListener("keydown", this._boundEscape);
    }
    get text() {
      return this.getAttribute("text") || this.getAttribute("help") || this.textContent.trim() || "";
    }
    set text(value) {
      if (value === null || value === void 0) this.removeAttribute("text");
      else this.setAttribute("text", String(value));
    }
    get mode() {
      const mode = (this.getAttribute("mode") || this.getAttribute("help-mode") || "tooltip").toLowerCase();
      return mode === "inline" ? "inline" : "tooltip";
    }
    set mode(value) {
      if (value === null || value === void 0) this.removeAttribute("mode");
      else this.setAttribute("mode", String(value));
    }
    get open() {
      return this.hasAttribute("open");
    }
    set open(value) {
      this.toggleAttribute("open", Boolean(value));
    }
    _show() {
      if (this.mode !== "tooltip") return;
      this.open = true;
    }
    _hide() {
      if (this.mode !== "tooltip") return;
      this.open = false;
    }
    render() {
      const text = this.text || "Help text is not available.";
      const label = this.ariaLabel || this.label || "Help";
      const tooltipId = `${this.componentId}-tooltip`;
      if (this.mode === "inline") {
        this.shadowRoot.innerHTML = `<style> ` + styles4 + ` </style><span class="uib-help uib-help--inline" part="base"><span class="uib-help__inline" part="inline"><uib-icon name="info" decorative></uib-icon><span part="text"><slot>` + escapeHtml(text) + `</slot></span></span></span>`;
        return;
      }
      this.shadowRoot.innerHTML = `<style> ` + styles4 + ` </style><span class="uib-help" part="base"><button class="uib-help__button" part="button" type="button" aria-label="` + escapeHtml(label) + `" aria-describedby="` + tooltipId + `" aria-expanded="` + (this.open ? "true" : "false") + `" ><uib-icon name="help" decorative></uib-icon></button><span id="` + tooltipId + `" class="uib-help__tooltip" part="tooltip" role="tooltip" ` + (this.open ? "" : "hidden") + ` ><slot>` + escapeHtml(text) + `</slot></span></span>`;
      const button = this.shadowRoot.querySelector("button");
      button?.addEventListener("mouseenter", () => this._show());
      button?.addEventListener("mouseleave", () => this._hide());
      button?.addEventListener("focus", () => this._show());
      button?.addEventListener("blur", () => this._hide());
      button?.addEventListener("click", () => {
        this.open = !this.open;
      });
    }
  };
  defineUiBaseElement("uib-help", UibHelp);

  // node_modules/@ui-base/ui/src/label/uib-label.js
  var globalStyles = `
uib-label{display:inline-flex;max-width:100%;font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);color:var(--uib-color-ink,#13294b)}uib-label[hidden]{display:none}.uib-label{display:inline-flex;align-items:center;gap:.4rem;max-width:100%;font-weight:800;line-height:1.35}.uib-label__text{min-width:0;overflow-wrap:anywhere}.uib-label__required{color:var(--uib-color-danger,#b4232a);font-weight:900}.uib-label__accessible{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}uib-label[disabled]{opacity:.62}uib-label[invalid] .uib-label{color:var(--uib-color-danger,#b4232a)}
`;
  var UibLabel = class extends UibBaseElement {
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "for", "text", "accessible-text"];
    }
    constructor() {
      super();
      this._initialContent = "";
      this._rendering = false;
    }
    connectedCallback() {
      ensureGlobalStyle("uib-label-global-styles", globalStyles);
      if (!this._initialContent) this._initialContent = this.innerHTML.trim();
      this.render();
    }
    attributeChangedCallback() {
      if (!this._rendering && this.isConnected) this.render();
    }
    get htmlFor() {
      return this.getAttribute("for") || "";
    }
    set htmlFor(value) {
      if (value === null || value === void 0) this.removeAttribute("for");
      else this.setAttribute("for", String(value));
    }
    get text() {
      return this.getAttribute("text") || "";
    }
    set text(value) {
      if (value === null || value === void 0) this.removeAttribute("text");
      else this.setAttribute("text", String(value));
    }
    get accessibleText() {
      return this.getAttribute("accessible-text") || "";
    }
    set accessibleText(value) {
      if (value === null || value === void 0) this.removeAttribute("accessible-text");
      else this.setAttribute("accessible-text", String(value));
    }
    render() {
      this._rendering = true;
      const visibleText = this.text ? escapeHtml(this.text) : this._initialContent || escapeHtml(this.label || this.name || "Label");
      const required = this.required ? '<span class="uib-label__required" aria-hidden="true">*</span>' : "";
      const accessible = this.accessibleText ? `<span class="uib-label__accessible">` + escapeHtml(this.accessibleText) + `</span>` : "";
      const help = this.help ? `<uib-help text="` + escapeHtml(this.help) + `" mode="` + escapeHtml(this.helpMode) + `"></uib-help>` : "";
      const content = `<span class="uib-label__text">` + visibleText + accessible + `</span>` + required + help;
      const title = this.titleText ? ` title="${escapeHtml(this.titleText)}"` : "";
      const label = this.htmlFor ? `<label class="uib-label" part="label" for="` + escapeHtml(this.htmlFor) + `"` + title + `>` + content + `</label>` : `<span class="uib-label" part="label"` + title + `>` + content + `</span>`;
      this.innerHTML = label;
      this._rendering = false;
    }
  };
  defineUiBaseElement("uib-label", UibLabel);

  // node_modules/@ui-base/forms/src/select-options.js
  function selectOptions(legacy, structured) {
    if (structured === null || structured === void 0) return (legacy || "").split(",").map((s) => s.trim()).filter(Boolean).map((value) => ({ value, label: value }));
    try {
      const items = JSON.parse(structured);
      if (!Array.isArray(items) || items.some((o) => !o || typeof o.value !== "string" || typeof o.label !== "string" || Object.keys(o).some((k) => !["value", "label", "disabled"].includes(k)) || o.disabled !== void 0 && typeof o.disabled !== "boolean") || new Set(items.map((o) => o.value)).size !== items.length) return [];
      return items;
    } catch {
      return [];
    }
  }

  // node_modules/@ui-base/forms/src/recent-values.js
  var RECENT_VALUES_PREFIX = "uib:recent:";
  var DEFAULT_RECENT_VALUES_LIMIT = 5;
  var MAX_RECENT_VALUE_LENGTH = 100;
  function normalizeRecentValue(value) {
    return String(value ?? "").trim().replace(/\s+/g, " ");
  }
  function parseRecentValuesLimit(value) {
    if (value === null || value === void 0 || String(value).trim() === "") return DEFAULT_RECENT_VALUES_LIMIT;
    const parsed = Number.parseInt(String(value), 10);
    if (!Number.isFinite(parsed)) return DEFAULT_RECENT_VALUES_LIMIT;
    return parsed;
  }
  function recentValuesStorageKey(keyOrName) {
    const key = normalizeRecentValue(keyOrName);
    return key ? `${RECENT_VALUES_PREFIX}${key}` : "";
  }
  function safeLocalStorage() {
    try {
      if (typeof window === "undefined" || !window.localStorage) return null;
      const storage = window.localStorage;
      const testKey = `${RECENT_VALUES_PREFIX}test`;
      storage.setItem(testKey, "[]");
      storage.removeItem(testKey);
      return storage;
    } catch {
      return null;
    }
  }
  function loadRecentValues(storageKey) {
    const storage = safeLocalStorage();
    if (!storage || !storageKey) return [];
    try {
      const parsed = JSON.parse(storage.getItem(storageKey) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((value) => typeof value === "string").map((value) => normalizeRecentValue(value)).filter(Boolean).filter((value) => value.length <= MAX_RECENT_VALUE_LENGTH);
    } catch {
      return [];
    }
  }
  function saveRecentValue(storageKey, value, limit) {
    const storage = safeLocalStorage();
    const normalizedLimit = parseRecentValuesLimit(limit);
    const normalizedValue = normalizeRecentValue(value);
    if (!storage || !storageKey || normalizedLimit <= 0 || !normalizedValue || normalizedValue.length > MAX_RECENT_VALUE_LENGTH) return [];
    const current = loadRecentValues(storageKey);
    const compareValue = normalizedValue.toLocaleLowerCase();
    const next = [
      normalizedValue,
      ...current.filter((item) => item.toLocaleLowerCase() !== compareValue)
    ].slice(0, normalizedLimit);
    try {
      storage.setItem(storageKey, JSON.stringify(next));
    } catch {
      return [];
    }
    return next;
  }

  // node_modules/@ui-base/forms/src/form-control-base.js
  var formControlStyles = `
:host{display:block;color:var(--uib-color-ink,#13294b);font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)}*,*::before,*::after{box-sizing:border-box}.uib-field{display:grid;gap:var(--uib-forms-field-gap,.35rem);max-width:100%}.uib-field__label{display:inline-flex;align-items:center;gap:.35rem;line-height:1.35}.uib-control{width:100%;font:inherit}.uib-control:focus-visible{outline:none}textarea.uib-control{resize:vertical}select.uib-control{cursor:pointer}
`;
  var UibFormControlBase = class extends UibBaseElement {
    static formAssociated = true;
    static inputType = "text";
    static controlKind = "input";
    static get observedAttributes() {
      return [
        ...UibBaseElement.commonAttributes,
        "value",
        "placeholder",
        "min",
        "max",
        "minlength",
        "maxlength",
        "pattern",
        "step",
        "options",
        "option-items",
        "autocomplete",
        "recent-values",
        "recent-values-limit",
        "recent-values-key"
      ];
    }
    constructor() {
      super();
      this._value = "";
      this._initialized = false;
      this._reflecting = false;
      this._internals = null;
      this._submitForm = null;
      this._handleNativeSubmit = () => this.saveRecentValue();
      try {
        if (typeof this.attachInternals === "function") this._internals = this.attachInternals();
      } catch {
        this._internals = null;
      }
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      if (!this._initialized) this._value = this.getAttribute("value") || "";
      this._initialized = true;
      this._updateFormValue();
      this._bindSubmitForm();
      this.render();
    }
    disconnectedCallback() {
      this._unbindSubmitForm();
    }
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue || this._reflecting) return;
      if (name === "value") this._value = newValue || "";
      if (this.isConnected) {
        this._updateFormValue();
        this.render();
      }
    }
    get value() {
      return this._value ?? "";
    }
    set value(value) {
      const oldValue = this.value;
      this._value = value === null || value === void 0 ? "" : String(value);
      this._reflecting = true;
      this.setAttribute("value", this._value);
      this._reflecting = false;
      this._updateFormValue();
      if (this.isConnected) this.render();
      if (oldValue !== this._value) this.emitValueChange(`${this.localName}-change`, oldValue, this._value);
    }
    get placeholder() {
      return this.getAttribute("placeholder") || "";
    }
    get recentValues() {
      return this.hasAttribute("recent-values");
    }
    set recentValues(value) {
      this.toggleAttribute("recent-values", Boolean(value));
    }
    get recentValuesLimit() {
      return parseRecentValuesLimit(this.getAttribute("recent-values-limit"));
    }
    set recentValuesLimit(value) {
      if (value === null || value === void 0 || String(value).trim() === "") this.removeAttribute("recent-values-limit");
      else this.setAttribute("recent-values-limit", String(value));
    }
    get recentValuesKey() {
      return this.getAttribute("recent-values-key") || "";
    }
    set recentValuesKey(value) {
      if (value === null || value === void 0 || String(value).trim() === "") this.removeAttribute("recent-values-key");
      else this.setAttribute("recent-values-key", String(value));
    }
    get recentValuesStorageKey() {
      return recentValuesStorageKey(this.recentValuesKey || this.name);
    }
    _supportsRecentValues() {
      return this.constructor.controlKind === "input" && ["text", "email", "tel", "url", "search"].includes(this.constructor.inputType);
    }
    _recentValuesEnabled() {
      return this.recentValues && this._supportsRecentValues() && this.recentValuesLimit > 0 && Boolean(this.recentValuesStorageKey);
    }
    _recentValues() {
      if (!this._recentValuesEnabled()) return [];
      return loadRecentValues(this.recentValuesStorageKey).slice(0, this.recentValuesLimit);
    }
    _recentValuesListId() {
      return `${this.componentId}-recent-values`;
    }
    _bindSubmitForm() {
      const form = this._internals?.form || this.closest?.("form") || null;
      if (form === this._submitForm) return;
      this._unbindSubmitForm();
      this._submitForm = form;
      this._submitForm?.addEventListener?.("submit", this._handleNativeSubmit, true);
    }
    _unbindSubmitForm() {
      this._submitForm?.removeEventListener?.("submit", this._handleNativeSubmit, true);
      this._submitForm = null;
    }
    saveRecentValue() {
      if (!this._recentValuesEnabled()) return [];
      const values = saveRecentValue(this.recentValuesStorageKey, this.value, this.recentValuesLimit);
      if (values.length) {
        this.emitMtEvent("uib-recent-values-save", {
          name: this.name,
          key: this.recentValuesStorageKey,
          value: values[0],
          values,
          limit: this.recentValuesLimit
        });
        if (this.isConnected) this.render();
      }
      return values;
    }
    _constraints() {
      return {
        name: this.name,
        label: this.label || this.name,
        required: this.required,
        minlength: this.getAttribute("minlength"),
        maxlength: this.getAttribute("maxlength"),
        pattern: this.getAttribute("pattern"),
        min: this.getAttribute("min"),
        max: this.getAttribute("max"),
        type: this.constructor.inputType,
        error: this.error
      };
    }
    _validation() {
      return validateValue(this.value, this._constraints());
    }
    _updateFormValue() {
      if (this._internals && typeof this._internals.setFormValue === "function") {
        this._internals.setFormValue(this.value);
      }
    }
    checkValidity() {
      const result = this._validation();
      this.invalid = !result.valid;
      if (!result.valid) this._emitCommonControlEvent("invalid", null, { validation: result });
      return result.valid;
    }
    _eventDetail(extra = {}) {
      return {
        name: this.name,
        value: this.value,
        ...extra
      };
    }
    _emitCommonControlEvent(type, sourceEvent = null, extra = {}) {
      const detail = this._eventDetail({
        sourceEvent,
        ...extra
      });
      this.dispatchEvent(new CustomEvent(type, {
        bubbles: true,
        composed: true,
        cancelable: sourceEvent?.cancelable ?? false,
        detail
      }));
    }
    _emitKeyboardEvent(type, event) {
      this.dispatchEvent(new KeyboardEvent(type, {
        key: event.key,
        code: event.code,
        location: event.location,
        repeat: event.repeat,
        isComposing: event.isComposing,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        bubbles: true,
        composed: true,
        cancelable: event.cancelable
      }));
    }
    _bindCommonControlEvents(control) {
      if (!control) return;
      control.addEventListener("focus", (event) => this._emitCommonControlEvent("focus", event));
      control.addEventListener("blur", (event) => this._emitCommonControlEvent("blur", event));
      control.addEventListener("focusin", (event) => this._emitCommonControlEvent("focusin", event));
      control.addEventListener("focusout", (event) => this._emitCommonControlEvent("focusout", event));
      control.addEventListener("keydown", (event) => this._emitKeyboardEvent("keydown", event));
      control.addEventListener("keyup", (event) => this._emitKeyboardEvent("keyup", event));
      control.addEventListener("invalid", (event) => this._emitCommonControlEvent("invalid", event));
    }
    _handleInput(event) {
      const oldValue = this.value;
      this._value = event.currentTarget.value;
      this._updateFormValue();
      this.emitMtEvent("input", { name: this.name, oldValue, newValue: this.value });
    }
    _handleChange(event) {
      const oldValue = this.getAttribute("value") || "";
      const newValue = event.currentTarget.value;
      this._value = newValue;
      this._reflecting = true;
      this.setAttribute("value", newValue);
      this._reflecting = false;
      this._updateFormValue();
      this.checkValidity();
      this.emitValueChange(`${this.localName}-change`, oldValue, newValue);
    }
    _optionsMarkup() {
      const options = selectOptions(this.getAttribute("options"), this.getAttribute("option-items"));
      return options.map((option) => `<option value="` + escapeHtml(option.value) + `" ` + (option.value === this.value ? "selected" : "") + (option.disabled ? " disabled" : "") + `> ` + escapeHtml(option.label) + ` </option>`).join("");
    }
    _controlMarkup(inputId, describedBy) {
      const type = this.constructor.inputType;
      const controlParts = [
        "control",
        this.invalid ? "control-invalid" : "",
        this.disabled || this.readonly ? "control-disabled" : ""
      ].filter(Boolean).join(" ");
      const commonAttributes = `
      id="${inputId}"
      class="uib-control"
      part="${controlParts}"
      name="${escapeHtml(this.name)}"
      value="${escapeHtml(this.value)}"
      placeholder="${escapeHtml(this.placeholder)}"
      ${this.required ? "required" : ""}
      ${this.disabled ? "disabled" : ""}
      ${this.readonly ? "readonly" : ""}
      ${describedBy ? `aria-describedby="${escapeHtml(describedBy)}"` : ""}
      aria-invalid="${this.invalid ? "true" : "false"}"
    `;
      const limitAttributes = `
      ${this.getAttribute("min") ? `min="${escapeHtml(this.getAttribute("min"))}"` : ""}
      ${this.getAttribute("max") ? `max="${escapeHtml(this.getAttribute("max"))}"` : ""}
      ${this.getAttribute("minlength") ? `minlength="${escapeHtml(this.getAttribute("minlength"))}"` : ""}
      ${this.getAttribute("maxlength") ? `maxlength="${escapeHtml(this.getAttribute("maxlength"))}"` : ""}
      ${this.getAttribute("pattern") ? `pattern="${escapeHtml(this.getAttribute("pattern"))}"` : ""}
      ${this.getAttribute("step") ? `step="${escapeHtml(this.getAttribute("step"))}"` : ""}
      ${this.getAttribute("autocomplete") ? `autocomplete="${escapeHtml(this.getAttribute("autocomplete"))}"` : this._recentValuesEnabled() ? 'autocomplete="off"' : ""}
      ${this._recentValuesEnabled() ? `list="${escapeHtml(this._recentValuesListId())}"` : ""}
    `;
      if (this.constructor.controlKind === "textarea") {
        return `<textarea ` + commonAttributes + ` ` + limitAttributes + ` >` + escapeHtml(this.value) + `</textarea>`;
      }
      if (this.constructor.controlKind === "select") {
        return `<select id="` + inputId + `" class="uib-control" part="` + controlParts + `" name="` + escapeHtml(this.name) + `" ` + (this.required ? "required" : "") + ` ` + (this.disabled ? "disabled" : "") + ` ` + (describedBy ? `aria-describedby="${escapeHtml(describedBy)}"` : "") + ` aria-invalid="` + (this.invalid ? "true" : "false") + `" ><option value=""> Select... </option> ` + this._optionsMarkup() + ` <slot></slot></select>`;
      }
      const recentValues = this._recentValues();
      const datalist = recentValues.length ? `<datalist id="` + escapeHtml(this._recentValuesListId()) + `">` + recentValues.map((value) => `<option value="${escapeHtml(value)}"></option>`).join("") + `</datalist>` : "";
      return `<input type="` + escapeHtml(type) + `" ` + commonAttributes + ` ` + limitAttributes + ` >` + datalist;
    }
    render() {
      const inputId = `${this.componentId}-control`;
      const helpId = this.help ? `${this.componentId}-help` : "";
      const validation = this._validation();
      const shouldShowError = this.invalid || !validation.valid;
      const errorText = this.error || validation.message;
      const errorId = shouldShowError && errorText ? `${this.componentId}-error` : "";
      const describedBy = this.describedBy(helpId, errorId);
      const label = this.label || this.name || this.constructor.defaultLabel || "Field";
      const tooltipHelp = this.help && this.helpMode !== "inline" ? `<span id="` + helpId + `" class="uib-field__help" part="help"><uib-help text="` + escapeHtml(this.help) + `" mode="tooltip"></uib-help></span>` : "";
      const help = this.help && this.helpMode === "inline" ? `<span id="` + helpId + `" class="uib-field__help" part="help"><uib-help text="` + escapeHtml(this.help) + `" mode="` + escapeHtml(this.helpMode || "tooltip") + `" ></uib-help></span>` : "";
      const error = errorId ? `<div id="` + errorId + `" class="uib-field__error" part="error"> ` + escapeHtml(errorText) + ` </div>` : "";
      this.shadowRoot.innerHTML = `<style> ` + formControlStyles + ` </style><div class="uib-field" part="field"><span class="uib-field__label" part="label"><slot name="label"><uib-label for="` + inputId + `" text="` + escapeHtml(label) + `"></uib-label></slot> ` + (this.required ? '<span class="uib-field__required" part="required" aria-hidden="true">*</span>' : "") + ` ` + tooltipHelp + ` </span> ` + this._controlMarkup(inputId, describedBy) + ` ` + help + ` ` + error + ` </div>`;
      const control = this.shadowRoot.querySelector(".uib-control");
      control?.addEventListener("input", (event) => this._handleInput(event));
      control?.addEventListener("change", (event) => this._handleChange(event));
      this._bindCommonControlEvents(control);
    }
  };
  function defineFormControl(tagName, controlClass) {
    defineUiBaseElement(tagName, controlClass);
    return controlClass;
  }

  // node_modules/@ui-base/forms/src/controls/uib-forms-textbox.js
  var UibFormsTextbox = class extends UibFormControlBase {
    static inputType = "text";
    static defaultLabel = "Text";
    _textInput() {
      return this.shadowRoot?.querySelector("input") ?? null;
    }
    focus(options) {
      if (!this.disabled) this._textInput()?.focus(options);
    }
    get selectionStart() {
      return this._textInput()?.selectionStart ?? null;
    }
    set selectionStart(value) {
      const input = this._textInput();
      if (input) input.selectionStart = value;
    }
    get selectionEnd() {
      return this._textInput()?.selectionEnd ?? null;
    }
    set selectionEnd(value) {
      const input = this._textInput();
      if (input) input.selectionEnd = value;
    }
    get selectionDirection() {
      return this._textInput()?.selectionDirection ?? null;
    }
    set selectionDirection(value) {
      const input = this._textInput();
      if (input) input.selectionDirection = value;
    }
    setSelectionRange(start, end, direction) {
      this._textInput()?.setSelectionRange(start, end, direction);
    }
  };
  defineFormControl("uib-forms-textbox", UibFormsTextbox);

  // node_modules/@ui-base/forms/src/controls/uib-forms-textarea.js
  var UibFormsTextarea = class extends UibFormControlBase {
    static inputType = "text";
    static controlKind = "textarea";
    static defaultLabel = "Text area";
  };
  defineFormControl("uib-forms-textarea", UibFormsTextarea);

  // node_modules/@ui-base/forms/src/controls/uib-forms-email.js
  var UibFormsEmail = class extends UibFormControlBase {
    static inputType = "email";
    static defaultLabel = "Email";
  };
  defineFormControl("uib-forms-email", UibFormsEmail);

  // node_modules/@ui-base/forms/src/controls/uib-forms-phone.js
  var UibFormsPhone = class extends UibFormControlBase {
    static inputType = "tel";
    static defaultLabel = "Phone";
  };
  defineFormControl("uib-forms-phone", UibFormsPhone);

  // node_modules/@ui-base/forms/src/controls/uib-forms-number.js
  var UibFormsNumber = class extends UibFormControlBase {
    static inputType = "number";
    static defaultLabel = "Number";
  };
  defineFormControl("uib-forms-number", UibFormsNumber);

  // node_modules/@ui-base/forms/src/controls/uib-forms-select.js
  var UibFormsSelect = class extends UibFormControlBase {
    static inputType = "select";
    static controlKind = "select";
    static defaultLabel = "Select";
  };
  defineFormControl("uib-forms-select", UibFormsSelect);

  // node_modules/@ui-base/ui/src/forms/uib-checkbox.js
  var styles5 = `
:host{--uib-checkbox-text:var(--uib-color-ink,#13294b);--uib-checkbox-muted:var(--uib-color-muted,#53657f);--uib-checkbox-background:var(--uib-color-surface,#fff);--uib-checkbox-border:var(--uib-color-border-strong,#aab8cc);--uib-checkbox-border-strong:var(--uib-color-primary,#174a8b);--uib-checkbox-checked:var(--uib-color-success,#2e7d32);--uib-checkbox-focus:var(--uib-focus-ring,0 0 0 4px rgba(23,74,139,.25));display:block;color:var(--uib-checkbox-text);font-family:var(--uib-font-family-sans,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)}*,*::before,*::after{box-sizing:border-box}.uib-checkbox{display:inline-flex;align-items:flex-start;gap:.55rem;min-height:1.8rem;max-width:100%;cursor:pointer;line-height:1.45}.uib-checkbox__input{width:1.05rem;height:1.05rem;min-width:1.05rem;margin:.17rem 0 0;padding:0;border:1px solid var(--uib-checkbox-border);border-radius:.3rem;background:var(--uib-checkbox-background);accent-color:var(--uib-checkbox-checked);cursor:pointer}.uib-checkbox__input:focus-visible{outline:none;box-shadow:var(--uib-checkbox-focus)}.uib-checkbox__content{display:grid;gap:.12rem;min-width:0}.uib-checkbox__label-row{display:inline-flex;gap:.35rem;align-items:center;min-width:0}.uib-checkbox__label{font-weight:800;overflow-wrap:anywhere}.uib-checkbox__required{color:var(--uib-color-danger,#b4232a);font-weight:900}.uib-checkbox__hint{color:var(--uib-checkbox-muted);font-size:var(--uib-font-size-sm,.875rem)}.uib-checkbox__error{color:var(--uib-color-danger,#b4232a);font-size:var(--uib-font-size-sm,.875rem)}.uib-checkbox--disabled,.uib-checkbox--readonly{cursor:not-allowed;opacity:.62}.uib-checkbox--disabled .uib-checkbox__input,.uib-checkbox--readonly .uib-checkbox__input{cursor:not-allowed}:host([invalid]) .uib-checkbox__input{border-color:var(--uib-color-danger,#b4232a)}@media(max-width:420px){.uib-checkbox{width:100%}}
`;
  var UibCheckbox = class extends UibBaseElement {
    static formAssociated = true;
    static get observedAttributes() {
      return [...UibBaseElement.commonAttributes, "value", "checked", "hint"];
    }
    constructor() {
      super();
      this._value = false;
      this._initialized = false;
      this._reflecting = false;
      this._internals = null;
      try {
        if (typeof this.attachInternals === "function") this._internals = this.attachInternals();
      } catch {
        this._internals = null;
      }
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      if (!this._initialized) this._initializeValueFromAttributes();
      this._updateFormValue();
      this.render();
    }
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue || this._reflecting) return;
      if (name === "value") {
        this._setValue(newValue, { emit: false, reflect: false });
        return;
      }
      if (name === "checked") {
        this._setValue(this.hasAttribute("checked"), { emit: false, reflect: false });
        return;
      }
      if (this.isConnected) this.render();
    }
    get value() {
      return this._value === true;
    }
    set value(value) {
      this._setValue(value, { emit: false, reflect: true });
    }
    get checked() {
      return this.value;
    }
    set checked(value) {
      this._setValue(value, { emit: false, reflect: true });
    }
    get hint() {
      return this.getAttribute("hint") || "";
    }
    set hint(value) {
      if (value === null || value === void 0) this.removeAttribute("hint");
      else this.setAttribute("hint", String(value));
    }
    formResetCallback() {
      this._initialized = false;
      this._initializeValueFromAttributes();
      this.render();
    }
    _initializeValueFromAttributes() {
      if (this.hasAttribute("value")) {
        this._setValue(this.getAttribute("value"), { emit: false, reflect: false });
        return;
      }
      this._setValue(this.hasAttribute("checked"), { emit: false, reflect: false });
    }
    _setValue(value, options = {}) {
      const { emit = false, reflect = false } = options;
      const oldValue = this.value;
      const newValue = parseBoolean(value, false);
      this._value = newValue;
      this._initialized = true;
      this._updateFormValue();
      if (reflect) this._reflectValue();
      if (this.isConnected) this.render();
      if (emit && oldValue !== newValue) this.emitValueChange("uib-checkbox-change", oldValue, newValue);
    }
    _reflectValue() {
      this._reflecting = true;
      this.setAttribute("value", booleanToAttribute(this._value));
      this.toggleAttribute("checked", this._value);
      this._reflecting = false;
    }
    _updateFormValue() {
      if (!this._internals || typeof this._internals.setFormValue !== "function") return;
      this._internals.setFormValue(String(this.value));
    }
    _handleInputChange(event) {
      if (this.disabled || this.readonly) return;
      this._setValue(event.currentTarget.checked, { emit: true, reflect: true });
    }
    render() {
      const labelText = this.label || this.getAttribute("aria-label") || getUiBaseMessage("checkbox.defaultLabel", "Checkbox");
      const labelMarkup = this.hasAttribute("label") || this.hasAttribute("aria-label") ? escapeHtml(labelText) : `<slot>` + escapeHtml(labelText) + `</slot>`;
      const helpId = this.help ? `${this.componentId}-help` : "";
      const errorId = this.error || this.invalid ? `${this.componentId}-error` : "";
      const describedBy = this.describedBy(helpId, errorId);
      const hintMarkup = this.hint ? `<span class="uib-checkbox__hint" part="hint">` + escapeHtml(this.hint) + `</span>` : "";
      const helpMarkup = this.help ? `<uib-help id="` + helpId + `" text="` + escapeHtml(this.help) + `" mode="` + escapeHtml(this.helpMode) + `"></uib-help>` : "";
      const errorMarkup = errorId ? `<span id="` + errorId + `" class="uib-checkbox__error" part="error">` + escapeHtml(this.error || `${labelText} is invalid.`) + `</span>` : "";
      const disabledClass = this.disabled ? " uib-checkbox--disabled" : "";
      const readonlyClass = this.readonly ? " uib-checkbox--readonly" : "";
      const described = describedBy ? `aria-describedby="${escapeHtml(describedBy)}"` : "";
      this.shadowRoot.innerHTML = `<style> ` + styles5 + ` </style><label class="uib-checkbox` + disabledClass + readonlyClass + `" part="field"><input class="uib-checkbox__input" part="input" type="checkbox" ` + (this.value ? "checked" : "") + ` ` + (this.disabled ? "disabled" : "") + ` ` + (this.required ? "required" : "") + ` ` + described + ` aria-invalid="` + (this.invalid ? "true" : "false") + `" /><span class="uib-checkbox__content" part="content"><span class="uib-checkbox__label-row"><span class="uib-checkbox__label" part="label"> ` + labelMarkup + ` </span> ` + (this.required ? '<span class="uib-checkbox__required" aria-hidden="true">*</span>' : "") + ` ` + helpMarkup + ` </span> ` + hintMarkup + ` ` + errorMarkup + ` </span></label>`;
      this.shadowRoot.querySelector("input")?.addEventListener("change", (event) => this._handleInputChange(event));
    }
  };
  defineUiBaseElement("uib-checkbox", UibCheckbox);

  // node_modules/@ui-base/forms/src/controls/uib-forms-checkbox.js
  var styles6 = `
:host{display:block}
uib-checkbox{display:block}
`;
  var UibFormsCheckbox = class extends UibBaseElement {
    static formAssociated = true;
    static get observedAttributes() {
      return [
        ...UibBaseElement.commonAttributes,
        "checked",
        "value",
        "hint"
      ];
    }
    constructor() {
      super();
      this._defaultChecked = null;
      this._internals = null;
      try {
        if (typeof this.attachInternals === "function") this._internals = this.attachInternals();
      } catch {
        this._internals = null;
      }
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      if (this._defaultChecked === null) this._defaultChecked = this.hasAttribute("checked");
      this._updateFormValue();
      this.render();
    }
    attributeChangedCallback() {
      if (this.isConnected) {
        this._updateFormValue();
        this.render();
      }
    }
    get checked() {
      return this.hasAttribute("checked");
    }
    set checked(value) {
      this.toggleAttribute("checked", Boolean(value));
    }
    get value() {
      return this.getAttribute("value") || "on";
    }
    set value(value) {
      if (value === null || value === void 0) this.removeAttribute("value");
      else this.setAttribute("value", String(value));
    }
    get hint() {
      return this.getAttribute("hint") || "";
    }
    set hint(value) {
      if (value === null || value === void 0) this.removeAttribute("hint");
      else this.setAttribute("hint", String(value));
    }
    formResetCallback() {
      this.checked = this._defaultChecked === true;
      this._updateFormValue();
      this.render();
    }
    _updateFormValue() {
      if (this._internals && typeof this._internals.setFormValue === "function") {
        this._internals.setFormValue(this.checked ? this.value : null);
      }
    }
    _validation() {
      if (this.required && !this.checked) {
        return {
          valid: false,
          message: this.error || `${this.label || this.name || "Checkbox"} is required.`
        };
      }
      return { valid: true, message: "" };
    }
    checkValidity() {
      const result = this._validation();
      this.invalid = !result.valid;
      if (!result.valid) this._emitCommonControlEvent("invalid", null, { validation: result });
      return result.valid;
    }
    _eventDetail(extra = {}) {
      return {
        name: this.name,
        checked: this.checked,
        value: this.checked ? this.value : "",
        ...extra
      };
    }
    _emitCommonControlEvent(type, sourceEvent = null, extra = {}) {
      this.dispatchEvent(new CustomEvent(type, {
        bubbles: true,
        composed: true,
        cancelable: sourceEvent?.cancelable ?? false,
        detail: this._eventDetail({ sourceEvent, ...extra })
      }));
    }
    _emitKeyboardEvent(type, event) {
      this.dispatchEvent(new KeyboardEvent(type, {
        key: event.key,
        code: event.code,
        location: event.location,
        repeat: event.repeat,
        isComposing: event.isComposing,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        bubbles: true,
        composed: true,
        cancelable: event.cancelable
      }));
    }
    _syncFromUiCheckbox(event) {
      event.stopPropagation();
      const oldValue = this.checked;
      const newValue = Boolean(event.detail?.newValue ?? event.currentTarget.checked);
      if (oldValue !== newValue) this.checked = newValue;
      this._updateFormValue();
      return { oldValue, newValue };
    }
    _handleUiCheckboxChange(event) {
      const { oldValue, newValue } = this._syncFromUiCheckbox(event);
      this.checkValidity();
      const detail = this._eventDetail({ oldValue, newValue });
      this.emitMtEvent("input", detail);
      this.emitMtEvent("change", detail);
      this.emitMtEvent("uib-forms-checkbox-change", detail);
    }
    _bindUiCheckboxEvents(control) {
      if (!control) return;
      control.addEventListener("uib-checkbox-change", (event) => this._handleUiCheckboxChange(event));
      control.addEventListener("change", (event) => event.stopPropagation());
      control.addEventListener("focus", (event) => this._emitCommonControlEvent("focus", event));
      control.addEventListener("blur", (event) => this._emitCommonControlEvent("blur", event));
      control.addEventListener("focusin", (event) => this._emitCommonControlEvent("focusin", event));
      control.addEventListener("focusout", (event) => this._emitCommonControlEvent("focusout", event));
      control.addEventListener("keydown", (event) => this._emitKeyboardEvent("keydown", event));
      control.addEventListener("keyup", (event) => this._emitKeyboardEvent("keyup", event));
      control.addEventListener("invalid", (event) => this._emitCommonControlEvent("invalid", event));
    }
    render() {
      const validation = this._validation();
      const shouldShowError = this.invalid || !validation.valid;
      const errorText = this.error || validation.message;
      const label = this.label || this.textContent.trim() || this.name || "Checkbox";
      const ariaLabel = this.ariaLabel || "";
      const ariaDescribedBy = this.describedBy();
      this.shadowRoot.innerHTML = `<style>` + styles6 + `</style><uib-checkbox exportparts="field,input,content,label,required,hint,help,error" ` + (this.checked ? "checked" : "") + ` ` + (this.disabled ? "disabled" : "") + ` ` + (this.readonly ? "readonly" : "") + ` ` + (this.required ? "required" : "") + ` ` + (this.invalid || !validation.valid ? "invalid" : "") + ` label="` + escapeHtml(label) + `" help="` + escapeHtml(this.help) + `" help-mode="` + escapeHtml(this.helpMode || "tooltip") + `" hint="` + escapeHtml(this.hint) + `" error="` + (shouldShowError ? escapeHtml(errorText) : "") + `" ` + (ariaLabel ? `aria-label="${escapeHtml(ariaLabel)}"` : "") + ` ` + (ariaDescribedBy ? `aria-describedby="${escapeHtml(ariaDescribedBy)}"` : "") + ` ></uib-checkbox>`;
      this._bindUiCheckboxEvents(this.shadowRoot.querySelector("uib-checkbox"));
    }
  };
  defineUiBaseElement("uib-forms-checkbox", UibFormsCheckbox);
})();
