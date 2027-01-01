import vegaEmbed from "vega-embed";

// Vega-Lite's `width: "container"` compiles down to a `width` signal that only
// re-evaluates on `window:resize`. That misses two cases we rely on: a chart
// embedded into a hidden Bootstrap tab pane measures a container of width zero
// and stays at the fallback width forever, and a chart whose column changes
// size without the window changing never follows. Feeding the observed
// container size into the signal covers both.
export function embedChart(target, spec, options = {}) {
  const { history = false, ...embedOptions } = options;
  const historySpec = history ? styleHistoryChart(spec, getHistoryTheme(), history === "bookmark") : spec;
  return vegaEmbed(target, historySpec, embedOptions).then((result) => {
    if (history) {
      observeHistoryTheme(resolve(target), result.view);
    }
    if (isResponsive(historySpec)) {
      observeContainerWidth(resolve(target), result.view);
    }
    return result;
  });
}

function resolve(target) {
  return typeof target === "string" ? document.querySelector(target) : target;
}

function isResponsive(spec) {
  if (spec.width === "container") {
    return true;
  }
  // Compiled Vega: vl-convert turns the container width into this signal.
  return (spec.signals ?? []).some(
    (signal) =>
      signal.name === "width" &&
      typeof signal.init === "string" &&
      signal.init.includes("containerSize"),
  );
}

function observeContainerWidth(element, view) {
  if (!element || typeof ResizeObserver === "undefined") {
    return;
  }
  let applied = null;
  new ResizeObserver(() => {
    // Read through the view's own container so we measure exactly what
    // `containerSize()` would have measured.
    const width = view.container()?.clientWidth ?? 0;
    if (width > 0 && width !== applied) {
      applied = width;
      view.signal("width", width).run();
    }
  }).observe(element);
}

// Only the explorer history charts opt in. Keep other Vega charts and their
// authored palettes, ranges and configurations unchanged.
function getHistoryTheme() {
  const dark = document.documentElement.dataset.bsTheme === "dark";
  return dark
    ? { background: "#272c31", text: "#c9d1da", title: "#eef2f6", grid: "#3b454f", axis: "#64717e" }
    : { background: "#f8f9fa", text: "#495057", title: "#212529", grid: "#dee2e6", axis: "#adb5bd" };
}

export function styleHistoryChart(original, theme, reserveLegend = false) {
  const spec = structuredClone(original);
  const reference = (key) => ({ signal: `historyTheme.${key}` });
  spec.signals = [...(spec.signals ?? []), { name: "historyTheme", value: theme }];
  spec.background = reference("background");
  spec.autosize = { type: "fit", contains: "padding", resize: true };
  // Fit includes labels, title and legend: every chart has the same total height.
  spec.height = 330;
  // Match the plot baseline of adjacent ranked charts, which use one legend row.
  spec.padding = { left: 12, top: 10, right: 12, bottom: reserveLegend ? 29 : 10 };
  spec.config = { ...spec.config, font: "system-ui, sans-serif", style: { ...spec.config?.style, cell: { stroke: "transparent" } } };
  for (const axis of spec.axes ?? []) {
    axis.labelColor = reference("text");
    axis.titleColor = reference("text");
    axis.gridColor = reference("grid");
    axis.tickColor = reference("axis");
    axis.domainColor = reference("axis");
    axis.labelFontSize = 12;
    axis.titleFontSize = 12;
    axis.titleFontWeight = "normal";
    axis.labelPadding = 7;
    axis.titlePadding = 9;
    axis.gridOpacity = 0.8;
    axis.tickSize = 3;
    axis.tickCount = { signal: axis.orient === "bottom" ? "ceil(width / 90)" : "ceil(height / 55)" };
  }
  if (spec.title && typeof spec.title === "object") {
    Object.assign(spec.title, { color: reference("title"), fontSize: 14, fontWeight: 600, anchor: "start", offset: 10 });
  }
  for (const legend of spec.legends ?? []) {
    Object.assign(legend, { labelColor: reference("text"), titleColor: reference("title"), labelFontSize: 11, symbolStrokeWidth: 2, offset: 8 });
  }
  return spec;
}

function observeHistoryTheme(element, view) {
  if (!element || typeof MutationObserver === "undefined") return;
  const observer = new MutationObserver(() => {
    if (!element.isConnected) { observer.disconnect(); return; }
    view.signal("historyTheme", getHistoryTheme()).runAsync().catch(console.error);
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
}
