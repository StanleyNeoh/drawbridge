const otherPdfs = document.getElementById("other-pdfs");
const webQuery = document.getElementById("web-query");
const webSearch = document.getElementById("web-search-option");

export function setAccessControls(provider, disabled) {
  otherPdfs.disabled = disabled;
  webSearch.hidden = provider !== "deepseek";
  webQuery.disabled = disabled || webSearch.hidden;
}

export function requestAccess() {
  const request = { otherPdfs: otherPdfs.checked };
  if (document.getElementById("provider").value === "deepseek" && webQuery.value.trim()) request.webQuery = webQuery.value;
  return request;
}

export function clearRequestAccess() {
  otherPdfs.checked = false;
  webQuery.value = "";
}
