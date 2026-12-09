// Today's date where you are, as YYYY-MM-DD. (toISOString() gives the UTC date, which is
// already tomorrow in the evening across the Americas.)
export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
