// The folder picker is independent of attachment sharing and command approval.
const accountKey = store => JSON.stringify([store.endpoint || '', store.userId]);

export function folderPickerAccess(store) {
  if (!store.userId) return 'imported';
  const mode = store.folderPickerAccessByAccount?.[accountKey(store)] ??
    store.fileAccessByUser?.[store.userId];
  return mode === undefined || mode === 'all' ? 'all' : 'imported';
}

export function setFolderPickerAccess(store, mode) {
  store.folderPickerAccessByAccount = {...store.folderPickerAccessByAccount, [accountKey(store)]: mode};
}
