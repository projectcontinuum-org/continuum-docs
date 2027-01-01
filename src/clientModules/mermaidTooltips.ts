// Mermaid's node tooltips call `selection.transition()`, which only exists once d3-transition
// has patched d3-selection. The `d3` umbrella package is marked side-effect free, so the bundler
// drops that patch and hovering a diagram node throws "tooltipElem.transition is not a function".
import 'd3-transition';
