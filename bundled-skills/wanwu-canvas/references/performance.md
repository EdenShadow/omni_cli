# Canvas loading, refresh and rendering

Decide what must be fresh for the user's current action. A knowledge map can stay still until Refresh. A shared editor needs other people's edits as they arrive. One canvas can use both modes in different views.

| View | First load | While open |
| --- | --- | --- |
| Static page or immutable illustration | Load the page and visible assets | Local navigation, search, pan and zoom need no state reads. |
| Manual report, library or graph | Read the active view once | Refresh on explicit request. Keep tab focus, network recovery and unrelated task progress from triggering full reads. Apply a confirmed local edit to its affected section. |
| Live dashboard or editor | Let a stable watcher supply the initial state, or subscribe before listing a live collection | Merge revisions into the mounted view. Release subscriptions when the data is no longer needed. |
| Multiplayer or collaborative drawing | Join the relevant room or document | Use the host's [room](server-rooms.md) or [collaboration](collaboration.md) protocol for movement and transient input. Commit durable changes separately. |

## First useful frame

- Identify the data needed to **use** the opening view. Render it before waiting for hidden history, logs, inspectors, task lists, full-resolution media or exports. Load these on first use. A lightweight index can carry stable IDs, titles and relationships while detail opens on demand. Keep a shared index and its referenced records consistent when writing them.
- Use one `state.get(key)` for one record and `state.list(keys)` for related known keys. Each selective list accepts 1–32 distinct keys in the normal authoring pattern. Deduplicate keys first. Group by visible section and payload size. For many groups, show the first usable group promptly and bound the number in flight. An unrestricted `state.list()` reads the entire canvas.
- If a manifest supplies the keys, read it once and then batch the needed records. If the key set is already known, request it together. A separate revision-index request only pays off when it saves more transfer or decoding than the extra round trip costs.
- `data.collection(...).list({where, sort, limit})` filters, sorts and limits locally. A limit of 10 can still transfer the whole collection. Use [data services](data.md) for record events and scoped collection reads. For large histories, partition at authoring time or load a summary first. Follow [asset delivery](files.md#轻量首屏与素材发布) for large immutable files, thumbnails and authorized attachment URLs.
- Keep closed galleries and inactive tabs unmounted. Reserve the image dimensions, use the [gallery example](../examples/asset-gallery/gallery.mjs) for visible thumbnails and dispose bindings before replacing rows. Apply only changed records after a batch. A completed ticket or image request should update its own element without rebuilding the list. Load video posters first and defer media until play.
- In a cold session, count renders, ticket requests and bytes for the first viewport. Check scroll, a quick detail switch, reopening a panel, expired URLs, a failed image and restricted access. Record actual HTTP and decoding outcomes separately from CDN eligibility.
- On a slow link, give visible data and explicit user actions priority over prefetch. Drop queued speculative work when the user navigates. Measure transferred bytes as well as request count: combining unrelated large sections can delay first use.

## Manual refresh

Keep the last successful records in memory for the lifetime of the authorized view. Keep loading, last success and error state per section. Reuse an in-flight refresh for the same scope and selection. Here is a reader for one fixed group of 1–32 known keys:

```js
function manualSection(keys, patch) {
  const revisions = new Map();
  let pending;
  let active = true;
  return {
    refresh() {
      if (!active) throw new Error('Section closed');
      if (pending) return pending;
      pending = Wanwu.state.list(keys).then(({items}) => {
        if (!active) return;
        for (const item of items) {
          if (!keys.includes(item.key)) continue;
          if (item.revision <= (revisions.get(item.key) ?? -1)) continue;
          patch(item); // Update only this record and its affected UI.
          revisions.set(item.key, item.revision);
        }
      }).finally(() => { pending = undefined; });
      return pending;
    },
    dispose() { active = false; }
  };
}
```

Create the reader once per view and stable key group. The caller handles a rejected promise. With several independent sections, keep successes and expose which sections need a retry. Mark the whole view refreshed only when its required sections succeeded. If keys form one logical snapshot, stage all required parts and swap the snapshot together after checking their application-level version. A failed read keeps the previous snapshot. For first-load failure show an unavailable state. A successful missing-key response has revision 0, and a stored JSON `null` can have a positive revision.

For a manual view, label freshness as “Last checked [time]”. Advance that time after a successful check even if all revisions stayed the same. During a retry, keep the previous time and content visible. If the check fails, show the failure alongside that time. A connection indicator alone cannot tell the user when the displayed data was checked.

Measure page-initiated reads separately from host navigation. Returning to a canvas through the workspace may revalidate it, and the host can remount a non-reactive document if its stored data changed. A newly mounted page needs its initial read again. Do not add a dummy subscription to suppress this behavior.

Ignore late completions from a previous view, key set, canvas or signed-in user. At teardown dispose of the reader and its data. On access revocation clear protected content and stop reads. Preserve drafts separately from confirmed server values, and apply acknowledged writes through the same revision comparison as reads when they can overlap. In manual mode, leave retry to the user. If the workflow calls for automatic recovery and the SDK does not own it, coalesce retries, use capped backoff with jitter for transient failures and honor a supplied retry delay. Stop retrying access denials. For write timeouts follow the operation's own [retry and conflict contract](live-updates.md).

## Live views

`Wanwu.state.watch(keys, callback)` reads immediately and supplies **all watched keys** in every callback. A metadata key will be present even when only the log changes. Reconcile by key and revision. If metadata can change membership, compare the sorted, deduplicated IDs with the previous set. Keep the existing watch when equal. When the set changes, dispose of the old watch and retain valid records for surviving IDs. See the [live example](../examples/live-dashboard/index.html).

Let the watcher own initial load, catch-up and retries. Adding a second initial read, a polling interval, or a full reload on every reconnect multiplies traffic. `syncing` can mean a background revalidation. Keep visible data in place and use a subtle status for prolonged recovery. Report initial loading, confirmed failure, stale data and successful synchronization distinctly. Use the host connection status when displaying transport connectivity.

For an editable list or board, route each acknowledged write and its eventual push through the same revision check. A local edit followed by its echo should paint once and trigger no full-list read. Keep the user's draft through a conflict and retrieve the affected record when resolving it. Treat a burst of recovery signals as one reconciliation per affected collection, with a follow-up if a later signal invalidated the in-flight read.

## Drawing and interaction

Keep camera, zoom, selection, filters, scroll and drafts separate from downloaded content. Fit a graph on first usable layout or when the user chooses Fit. Updating a record should preserve the current view. A log-only edit should touch the log; a label change can patch the affected node. Rebuild topology only when nodes or edges actually change.

Coalesce visible changes into a single drawing frame. Cache geometry, text layout and decoded assets when profiling shows they are expensive. Cull offscreen objects or reduce detail during movement when necessary for the target device. Stop idle animation when nothing moves, pause expensive drawing for hidden views, and respect reduced motion. Keep pointer and camera response local. For shared cursors, coalesce transient updates to the latest position.

## Verify the generated page

When inspecting an existing canvas, use its ID and read the relevant state keys or files. Reuse fetched source during local iterations. Use a fixture with the same data shape for delayed reads, disconnects and conflicting edits. For live verification, reopen the intended view and observe the real operation.

Use representative data and instrument reads at the host/SDK boundary. Count requested keys, bytes and graph rebuilds separately. Compare cold open and warm refresh. Measure time to first usable content and input-to-frame delay. Exercise the paths the page implements:

| Exercise | Observable result |
| --- | --- |
| Leave a mounted manual view idle, switch browser focus, then pan and zoom | No page-initiated background knowledge-data reads. Unopened sections have loaded no data of their own. |
| Press Refresh twice while the first read is delayed; fail one group after a successful load | One in-flight read per group, successful sections remain usable, failing sections keep prior data and offer a scoped retry. |
| Replay the initial live snapshot and send a log-only change | Subscription count stays stable, identical revisions cause no redraw, the graph and camera stay in place. |
| Save a row, replay its echo, then deliver a burst of edits to different rows | Each new revision updates the relevant row, unaffected rows retain focus and identity, and the burst adds no full-list reads for an unbounded list. |
| Deliver an older response after a newer one; switch view while a request is pending | The newer record wins, deleted rows stay deleted, and the old view cannot paint into the new one. |
| Drag or type with network responses delayed | Local input responds immediately. Acknowledgement and persistence remain visible separately. |

When investigating a deployment, measure the **same canvas operation and payload** from the affected network. Record request count, transferred bytes, cold and reused-connection first-byte times, tail latency, failures, and time spent decoding/layout/drawing. A health check helps isolate connection setup. Compare server regions only with equivalent application work and client conditions.
