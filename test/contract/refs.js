"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkRef = exports.indexRefs = exports.QUALIFIED_REF = void 0;
/** Qualified refs: `@<snapshot_id>:e<N>` (desktop skill, "Refs"). Never hard-coded. */
exports.QUALIFIED_REF = /^@(s[0-9a-z]{4,40}):e([1-9][0-9]{0,6})$/;
function indexRefs(tree) {
    const map = new Map();
    const stack = [tree];
    while (stack.length) {
        const n = stack.pop();
        if (n.ref_id)
            map.set(n.ref_id, n);
        if (n.children)
            stack.push(...n.children);
    }
    return map;
}
exports.indexRefs = indexRefs;
/** A ref is usable only if well-formed, from the CURRENT snapshot, and present in it. */
function checkRef(ref, current, index = indexRefs(current.tree)) {
    if (typeof ref !== 'string')
        return { ok: false, reason: 'malformed_ref' };
    const m = exports.QUALIFIED_REF.exec(ref);
    if (!m)
        return { ok: false, reason: 'malformed_ref' };
    if (m[1] !== current.snapshot_id)
        return { ok: false, reason: 'stale_ref' };
    const node = index.get(ref);
    if (!node)
        return { ok: false, reason: 'unknown_ref' };
    return { ok: true, snapshotId: m[1], node };
}
exports.checkRef = checkRef;
