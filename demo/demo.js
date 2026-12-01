(() => {
  "use strict";


  const palettes = {
    green: {
      dark: Array.from({ length: 5 }, (_, i) => `hsl(100, 100%, ${i * 10 + 40}%)`),
      light: Array.from({ length: 5 }, (_, i) => `hsl(100, 100%, ${i * 10 + 20}%)`)
    },
    mono: {
      dark: Array.from({ length: 5 }, (_, i) => `hsl(200, 20%, ${i * 15 + 20}%)`),
      light: Array.from({ length: 5 }, (_, i) => `hsl(200, 20%, ${i * 15 + 10}%)`)
    },
    orange: {
      dark: Array.from({ length: 5 }, (_, i) => `hsl(30, 100%, ${i * 10 + 40}%)`),
      light: Array.from({ length: 5 }, (_, i) => `hsl(30, 100%, ${i * 10 + 40}%)`)
    },
    blues: {
      dark: Array.from({ length: 5 }, (_, i) => `hsl(200, 100%, ${i * 10 + 40}%)`),
      light: Array.from({ length: 5 }, (_, i) => `hsl(200, 100%, ${i * 10 + 20}%)`)
    },
    vibrant: {
      dark: Array.from({ length: 12 }, (_, i) => `hsl(${i * 30}, 70%, 50%)`),
      light: Array.from({ length: 12 }, (_, i) => `hsl(${i * 30}, 100%, 60%)`)
    },
  };
  let selectedPalette = Object.keys(palettes)[0];
  const paletteContainer = document.querySelector(".palettes");
  const paletteLabel = (name) => name[0].toUpperCase() + name.slice(1);
  // Native color inputs return hex; keep the effect's background configuration in HSL.
  function hexToHsl(hex) {
    const [red, green, blue] = hex.slice(1).match(/../g).map((channel) => parseInt(channel, 16) / 255);
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    const lightness = (max + min) / 2;
    const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
    let hue = 0;
    if (delta !== 0) {
      if (max === red) hue = ((green - blue) / delta) % 6;
      else if (max === green) hue = (blue - red) / delta + 2;
      else hue = (red - green) / delta + 4;
      hue = (hue * 60 + 360) % 360;
    }
    const round = (value) => Math.round(value * 100) / 100;
    return `hsl(${round(hue)}, ${round(saturation * 100)}%, ${round(lightness * 100)}%)`;
  }
  const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const effect = new window.Fireflies(document.querySelector("canvas"), {
    count: 150,
    colors: palettes[selectedPalette],
    theme: "auto",
    backgroundColors: { light: "hsl(80, 36%, 95.1%)", dark: "hsl(162, 41.67%, 4.71%)" },
    maxBlur: 5,
    maxFPS: 40,
    radius: [1.2, 3.2],
    autoStart: !reducedMotion.matches,
  });
  effect.update(1).render();

  function updatePaletteSelection() {
    document.querySelector("#palette-name").textContent = paletteLabel(selectedPalette);
    paletteContainer.querySelectorAll("[data-palette]").forEach((button) => {
      const selected = button.dataset.palette === selectedPalette;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }

  function renderPalettes() {
    const fragment = document.createDocumentFragment();
    for (const [name, palette] of Object.entries(palettes)) {
      const colors = palette[effect.theme];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "palette";
      button.dataset.palette = name;
      button.setAttribute("aria-label", `${paletteLabel(name)} palette`);
      button.title = `${paletteLabel(name)} — ${colors.length === 1 ? "single color" : `${colors.length} colors`}`;
      for (const color of colors) {
        const swatch = document.createElement("i");
        swatch.setAttribute("aria-hidden", "true");
        swatch.style.setProperty("--swatch", color);
        button.append(swatch);
      }
      fragment.append(button);
    }
    paletteContainer.replaceChildren(fragment);
    updatePaletteSelection();
  }

  function syncAppearance() {
    const theme = effect.theme;
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll("#appearance button[data-theme]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.theme === effect.options.theme));
    });
    document.querySelector('meta[name="theme-color"]').content = effect.options.backgroundColors[theme];
    document.querySelector("#appearance-status").textContent = `${theme[0].toUpperCase() + theme.slice(1)}${effect.options.theme === "auto" ? " · system" : ""}`;
    renderPalettes();
  }
  document.querySelector("#appearance").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-theme]");
    if (!button || !event.currentTarget.contains(button)) return;
    effect.configure({ theme: button.dataset.theme });
    syncAppearance();
  });
  for (const theme of ["light", "dark"]) {
    document.querySelector(`#background-${theme}`).addEventListener("input", (event) => {
      effect.configure({ backgroundColors: { [theme]: hexToHsl(event.target.value) } });
      syncAppearance();
    });
  }
  colorScheme.addEventListener("change", syncAppearance);
  syncAppearance();

  const pause = document.querySelector("#pause");

  function updateStatus() {
    pause.innerHTML = effect.running ? '<span aria-hidden="true">Ⅱ</span> Pause motion' : '<span aria-hidden="true">▷</span> Resume motion';
    document.querySelector("#status").textContent = `${effect.options.count} particles · ${effect.running ? "running" : "paused"}`;
  }

  pause.addEventListener("click", () => {
    if (effect.running) effect.stop();
    else effect.start();
    updateStatus();
  });
  document.querySelector("#shuffle").addEventListener("click", () => {
    effect.configure({}, { reset: true });
    // A manual step gives paused previews an immediately visible first frame.
    effect.update(1).render();
  });
  for (const [id, option, unit] of [["count", "count", ""], ["blur", "maxBlur", " px"], ["fps", "maxFPS", " fps"]]) {
    const input = document.querySelector(`#${id}`);
    const refresh = () => {
      document.querySelector(`#${id}-value`).value = input.value + unit;
      input.style.setProperty("--progress", `${(input.value - input.min) / (input.max - input.min) * 100}%`);
    };
    input.addEventListener("input", () => {
      effect.configure({ [option]: Number(input.value) });
      document.querySelector("#code-count").textContent = effect.options.count;
      refresh();
      updateStatus();
    });
    refresh();
  }
  paletteContainer.addEventListener("click", (event) => {
    const button = event.target.closest("[data-palette]");
    if (!button || !paletteContainer.contains(button)) return;
    selectedPalette = button.dataset.palette;
    effect.configure({ colors: palettes[selectedPalette] }, { reset: true });
    effect.update(1).render();
    updatePaletteSelection();
  });
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) effect.stop();
    updateStatus();
  });
  window.addEventListener("pagehide", () => effect.stop());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && !reducedMotion.matches) effect.start();
    updateStatus();
  });
  updateStatus();
})();
