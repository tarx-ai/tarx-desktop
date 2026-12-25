"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderObservation = void 0;
/**
 * Render a snapshot for a (possibly small) local model.
 * - Offscreen and disabled nodes are dropped; focused and editable nodes come first.
 * - Each element gets a short handle [n] valid for this observation only. The loop maps
 *   it back to the qualified ref of the same snapshot, so refs are never hard-coded and
 *   a handle can't outlive its snapshot.
 * - Unnamed menu-bar containers without a Click action are dropped.
 * - When dropHidden is set (a dialog the operator allowed the model to see), nodes marked hidden are dropped.
 * - Named menus stay visible. The observation never hides a menu to make a task easier.
 * - Password/secure field values are never shown.
 */
function renderObservation(snap, maxLines = 80, opts = {}) {
    const rows = [];
    const walk = (n, depth) => {
        const st = n.states ?? [];
        // An unnamed menu bar container (no Click) is not a useful target; models pick it for "File".
        const inertBar = !n.name?.trim() && /^menu(bar)?$/.test(n.role ?? '') && !(n.available_actions ?? []).includes('Click');
        if (n.ref_id && !inertBar && !st.includes('offscreen') && !st.includes('disabled') && !(opts.dropHidden && st.includes('hidden'))) {
            const editable = (n.available_actions ?? []).some(a => /SetValue|TypeText/.test(a));
            rows.push({ node: n, depth, score: (st.includes('focused') ? 4 : 0) + (editable ? 2 : 0) });
        }
        for (const c of n.children ?? [])
            walk(c, n.ref_id ? depth + 1 : depth);
    };
    walk(snap.tree, 0);
    const ordered = [...rows.filter(r => r.score > 0).sort((a, b) => b.score - a.score), ...rows.filter(r => r.score === 0)].slice(0, maxLines);
    const handles = new Map();
    const lines = ordered.map((r, i) => {
        const n = r.node, h = i + 1;
        handles.set(h, n.ref_id);
        const secret = /password|secure/i.test(n.role ?? '');
        const val = n.value == null ? '' : secret ? ' value=<hidden>' : ` value=${JSON.stringify(trim(n.value, 120))}`;
        const name = n.name?.trim() ? ` ${JSON.stringify(trim(n.name.trim(), 60))}` : '';
        const st = n.states?.length ? ` [${n.states.join(',')}]` : '';
        const acts = n.available_actions?.length ? ` {${n.available_actions.join(',')}}` : '';
        return `[${h}] ${n.role ?? '?'}${name}${val}${st}${acts}`;
    });
    const hidden = rows.length - ordered.length;
    if (hidden > 0)
        lines.push(`(${hidden} more elements not shown)`);
    return { text: lines.join('\n'), handles };
}
exports.renderObservation = renderObservation;
const trim = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
