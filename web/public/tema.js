// Aplica el tema guardado antes de pintar, para que no parpadee.
(function () {
  var saved = localStorage.getItem("docum.tema");
  var dark = saved ? saved === "oscuro" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "oscuro" : "claro";
})();
