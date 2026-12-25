"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mayDeleteHarnessDoc = exports.denyAll = exports.buildActionArgv = exports.parseModelStep = exports.MODEL_STEP_SCHEMA = exports.classifyRisk = exports.ALLOWED_COMMANDS = exports.REF_COMMANDS = void 0;
const refs_js_1 = require("./refs.js");
/** Ref-targeted actions from the installed desktop skill. No launch/close/web/clipboard/drag. */
exports.REF_COMMANDS = ['click', 'type', 'set-value', 'clear', 'focus', 'select', 'toggle', 'check', 'uncheck', 'expand', 'collapse', 'scroll-to'];
exports.ALLOWED_COMMANDS = [...exports.REF_COMMANDS, 'press'];
/** Key combos the loop may send without approval. Everything else needs approval. */
const SAFE_COMBOS = new Set(['tab', 'shift+tab', 'escape', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
    // Select all: changes the selection only, never content.
    'ctrl+a', 'cmd+a']);
const COMBO_RE = /^(?:(?:cmd|ctrl|alt|shift|meta|super)\+){0,3}[a-z0-9]{1,12}$/;
const MAX_TEXT = 2000;
const RISK_WORDS = [
    ['send', /\b(send|reply|post|publish|share|tweet|forward|invite|message)\b/i],
    ['delete', /\b(delete|remove|erase|trash|discard|wipe|uninstall|empty|destroy|clear all)\b/i],
    ['submit', /\b(submit|confirm|apply|ok|done|sign|accept|agree|continue|save|upload|sync)\b/i],
    ['purchase', /\b(buy|purchase|pay|checkout|check out|order|subscribe|donate|transfer|place order)\b/i],
    ['settings', /\b(settings|preferences|account|password|privacy|permission|security|sign out|log ?out|reset)\b/i],
];
/** Apps where any mutation needs approval regardless of the target's label. */
const SENSITIVE_APPS = /(settings|preferences|keychain|password|1password|bitwarden|wallet|bank|terminal|iterm|console|mail|outlook|messages|slack|signal|telegram|whatsapp|discord|server|daemon|network|firewall|sharing|control.?panel|safari|chrome|firefox|edge|brave|browser)/i;
const NETWORK_ACCESS = /\b(network|daemon|server|listen|bind|port|socket|proxy|tunnel|forwarding|firewall|inbound|outbound|ingress|egress|expose|exposure|public interface|lan|wan|tcp|udp)\b|0\.0\.0\.0|\[::\]/i;
const CREDENTIAL_ACCESS = /\b(password|passcode|credential|secret|token|api.?key|sign.?in|log.?in|authenticate)\b/i;
const PLAIN_TEXT_APPS = /^(textedit|mousepad|notepad(?:\.exe)?|fakepad)$/i;
const NAVIGATION = new Set(['focus', 'expand', 'collapse', 'scroll-to']);
const EDITABLE_ROLE = /^(textfield|text|entry|document|textarea|editbar|paragraph|text area)$/i;
const isEditable = (n) => !!n && EDITABLE_ROLE.test(n.role ?? '') && (n.available_actions ?? []).some(a => /SetValue|TypeText/.test(a));
function classifyRisk(action, node, app, opts = {}) {
    const label = `${node?.name ?? ''} ${node?.description ?? ''}`;
    const text = `${action.text ?? ''} ${action.value ?? ''}`;
    if (node?.role && /password|secure/i.test(node.role) || CREDENTIAL_ACCESS.test(label)) {
        return { level: 'high', category: 'credential', why: 'credential access requires approval' };
    }
    if (SENSITIVE_APPS.test(app))
        return { level: 'high', category: 'settings', why: 'sensitive application requires approval' };
    if (NETWORK_ACCESS.test(`${app} ${label} ${text}`))
        return { level: 'high', category: 'external', why: 'network or service access requires approval' };
    if (action.command === 'clear' || action.command === 'set-value') {
        return { level: 'high', category: 'delete', why: 'clearing or replacing content requires approval' };
    }
    if (action.command === 'press') {
        const combo = (action.combo ?? '').toLowerCase();
        if (SAFE_COMBOS.has(combo))
            return { level: 'low' };
        return { level: 'high', category: combo === 'return' || combo === 'enter' ? 'submit' : 'keystroke', why: 'key action requires approval' };
    }
    for (const [category, pattern] of RISK_WORDS) {
        if (pattern.test(label))
            return { level: 'high', category, why: 'sensitive target requires approval' };
    }
    if (NAVIGATION.has(action.command))
        return { level: 'low' };
    if (/\n|\r/.test(text) && !(opts.multilineText === true && action.command === 'type' && isEditable(node))) {
        return { level: 'high', category: 'submit', why: 'text contains a newline' };
    }
    // A fresh, empty editor field is the only automatic content mutation. Unknown
    // controls, existing content and selection state go to the approval hook.
    if (action.command === 'type' && PLAIN_TEXT_APPS.test(app) && isEditable(node) && node?.value === '')
        return { level: 'low' };
    return { level: 'high', category: 'external', why: 'action effect requires approval' };
}
exports.classifyRisk = classifyRisk;
/** Constrain local generation to the same action vocabulary; runtime policy remains authoritative. */
exports.MODEL_STEP_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['status'],
    properties: {
        status: { type: 'string', enum: ['act', 'done', 'blocked'] },
        reason: { type: 'string', maxLength: 200 },
        action: { type: 'object', additionalProperties: false, required: ['command'], properties: {
                command: { type: 'string', enum: [...exports.ALLOWED_COMMANDS] },
                target: { type: 'integer', minimum: 1, maximum: 9999 },
                text: { type: 'string', maxLength: 2000 }, value: { type: 'string', maxLength: 2000 }, combo: { type: 'string', maxLength: 50 },
            } },
        expect: { anyOf: [
                { type: 'object', additionalProperties: false, required: ['kind', 'value'], properties: { kind: { const: 'value_equals' }, value: { type: 'string', maxLength: 2000 }, role: { type: 'string', maxLength: 80 } } },
                { type: 'object', additionalProperties: false, required: ['kind', 'text'], properties: { kind: { const: 'text_present' }, text: { type: 'string', minLength: 1, maxLength: 2000 } } },
                { type: 'object', additionalProperties: false, required: ['kind', 'name'], properties: { kind: { const: 'element_gone' }, name: { type: 'string', minLength: 1, maxLength: 200 }, role: { type: 'string', maxLength: 80 } } },
                { type: 'object', additionalProperties: false, required: ['kind'], properties: { kind: { const: 'none' } } },
            ] },
    },
};
/** Parse untrusted model JSON into a ModelStep (structure only). */
function parseModelStep(raw) {
    let v;
    const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try {
        v = JSON.parse(trimmed);
    }
    catch {
        return { error: 'model output is not JSON' };
    }
    if (!v || typeof v !== 'object')
        return { error: 'model output is not an object' };
    if (v.status === 'done' || v.status === 'blocked')
        return { status: v.status, reason: str(v.reason) };
    if (v.status !== 'act')
        return { error: 'status must be act|done|blocked' };
    const a = v.action;
    if (!a || typeof a !== 'object' || typeof a.command !== 'string')
        return { error: 'action.command missing' };
    const e = v.expect ?? { kind: 'none' };
    const expect = e.kind === 'value_equals' && typeof e.value === 'string' ? { kind: 'value_equals', value: e.value, role: str(e.role) }
        : e.kind === 'text_present' && typeof e.text === 'string' && e.text ? { kind: 'text_present', text: e.text }
            : e.kind === 'element_gone' && typeof e.name === 'string' && e.name ? { kind: 'element_gone', name: e.name, role: str(e.role) }
                : e.kind === 'none' || e.kind === undefined ? { kind: 'none' } : null;
    if (!expect)
        return { error: 'expect is malformed' };
    // A press key sometimes arrives in "text" or "key". It is still checked as a combo.
    const combo = str(a.combo) ?? (a.command === 'press' ? str(a.key) ?? str(a.text) : undefined);
    return { status: 'act', reason: str(v.reason), expect, action: { command: a.command, ref: str(a.ref), target: Number.isInteger(a.target) && a.target > 0 && a.target < 10000 ? a.target : undefined, text: str(a.text), value: str(a.value), combo } };
}
exports.parseModelStep = parseModelStep;
const str = (x) => (typeof x === 'string' ? x : undefined);
/** Validate a ModelAction against the CURRENT snapshot and translate to argv. */
function buildActionArgv(action, snap, app, index = (0, refs_js_1.indexRefs)(snap.tree), opts = {}) {
    if (!exports.ALLOWED_COMMANDS.includes(action.command))
        return { ok: false, reason: `command not allowed: ${String(action.command).slice(0, 40)}` };
    if (action.command === 'press') {
        const combo = (action.combo ?? '').toLowerCase();
        if (!COMBO_RE.test(combo))
            return { ok: false, reason: 'invalid key combo' };
        // press goes to the focused element; it is never paired with a ref.
        return { ok: true, argv: ['press', combo], risk: classifyRisk(action, undefined, app, opts) };
    }
    const rc = (0, refs_js_1.checkRef)(action.ref, snap, index);
    if (!rc.ok)
        return { ok: false, reason: rc.reason };
    const ref = action.ref;
    const argv = [action.command, ref];
    // A click on an element that lists its actions but has no Click would only be refused by the
    // accessibility layer (POLICY_DENIED); say why up front so the model can pick another element.
    const acts = rc.node?.available_actions;
    if (action.command === 'click' && Array.isArray(acts) && acts.length && !acts.some(a => /^(Click|Press|Activate|Toggle)$/.test(a))) {
        return { ok: false, reason: `this ${rc.node?.role ?? 'element'} has no Click action (it only offers ${acts.join(', ')})` };
    }
    if (action.command === 'type') {
        if (typeof action.text !== 'string' || !action.text)
            return { ok: false, reason: 'type requires text' };
        if (action.text.length > MAX_TEXT)
            return { ok: false, reason: 'text too long' };
        argv.push(action.text);
    }
    else if (action.command === 'set-value' || action.command === 'select') {
        const v = action.value ?? action.text;
        if (typeof v !== 'string')
            return { ok: false, reason: `${action.command} requires value` };
        if (v.length > MAX_TEXT)
            return { ok: false, reason: 'value too long' };
        argv.push(v);
    }
    // Positional free text must not be parsed as a flag by the CLI.
    if (argv.length === 3 && argv[2].startsWith('-'))
        return { ok: false, reason: 'text may not start with "-"' };
    return { ok: true, argv, node: rc.node, risk: classifyRisk(action, rc.node, app, opts) };
}
exports.buildActionArgv = buildActionArgv;
const denyAll = async () => false;
exports.denyAll = denyAll;
function mayDeleteHarnessDoc(doc, obs) {
    if (!doc || !doc.createdByRun || !doc.verifiedBlankAtCreation)
        return false;
    if (!doc.runId || doc.runId !== obs.runId)
        return false;
    if (!doc.windowId || doc.windowId !== obs.windowId)
        return false;
    if (typeof obs.text !== 'string' || obs.text !== doc.expectedText)
        return false;
    if (obs.title !== undefined && !/^Untitled( \d+)?$/.test(obs.title))
        return false;
    return true;
}
exports.mayDeleteHarnessDoc = mayDeleteHarnessDoc;
