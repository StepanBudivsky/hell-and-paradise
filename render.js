import { klines, klinesData, currentInterval} from "./chart-data.js";
import { onIntervalChange } from "./control.js";
import * as main from "./main.js";
import { globalSettingByInterval, localSettingByInterval, localRenderDataByInterval} from "./settingsData/program-settings.js";
import { autoPlacement } from "./core/lib/wave-methods/auto-placment.js";
import { autoSort } from "./core/lib/wave-methods/auto-sort.js";
import { zigzag } from "./chart/renderers/chart-render-line.js";
import { initStateFromDots, updateAllMarkers, updateAllUI } from "./ui/panels/dots-panel.js";
import { createFibanachiLines } from "./core/hand-held-indicators/create-fibanachi-lines.js";

const calculateButton = document.querySelector("#calculate-button");
const reloadButton = document.querySelector("#reload-button");
const clearButton = document.querySelector("#clear-button");

// кнопки збереження графіків вищого рівння на нищому рівні
const graph5mVis = document.querySelector("#graph5mVis");
const graph15mVis = document.querySelector("#graph15mVis");
const graph30mVis = document.querySelector("#graph30mVis");
const graph1hVis = document.querySelector("#graph1hVis");

const autoPlac = document.querySelector("#autoPlacement");
const autoSorting = document.querySelector("#autoSorting");

export let renderSettings = globalSettingByInterval["1m"];

export function setActiveSettings(interval) {
    renderSettings = globalSettingByInterval[interval];
}

export function changeTextStatus(textLine, status, priceLevel = 0) {
    textLine.applyOptions({ price: priceLevel, lineVisible: status, axisLabelVisible: status, });
}

function createWawe(dataGraph, dotStart, dotEnd, lenLine, statusStart, scaleTime){
    let wawe = [];
    let lenBetween = (dotEnd - dotStart) * scaleTime + lenLine * scaleTime;   
    let diferent = (dotEnd - dotStart) * scaleTime;

    let dotStartValue = dataGraph[dotStart].high;
    let dotEndValue = dataGraph[dotEnd].high;

    if (statusStart){
        dotStartValue = dataGraph[dotStart].low;
        dotEndValue = dataGraph[dotEnd].low;
    }

    let difvalue =  (dotStartValue - dotEndValue) / diferent;

    for (let index = 0; index < lenBetween; index++) {
        if (klines[0].time <= dataGraph[dotStart].time + renderSettings.stepBetweenChart * index) {
            wawe.push({ time: dataGraph[dotStart].time + renderSettings.stepBetweenChart * index, value: dotStartValue - difvalue * index});
        }
    }
    return wawe;
}

export function createHorizontalLine (timeDot, valuaDot, lenLine) {
    let lineNew = [];
    for (let index = 0; index < lenLine; index++) {
        if (klines[0].time <= timeDot + renderSettings.stepBetweenChart * index) {
            lineNew.push({ time: timeDot + renderSettings.stepBetweenChart * index, value: valuaDot});
        }
    }
    return lineNew;
}
  
const WAVE_COUNT = 5;

function renderWaves(dataGraph, setting, lineData, linesGroup, scale) {
    const startDot = setting.startDot;

    for (let n = 1; n <= WAVE_COUNT; n++) {
        const waveSettings = setting[`wawe${n}Settings`];
        let waveData = [];

        if (waveSettings[`wawe${n}Visibility`]) {
            waveData = createWawe(
                dataGraph,
                setting.dots[startDot].value,
                setting.dots[n + 1].value,          // хвиля 1 -> dots[2], ... хвиля 5 -> dots[6]
                waveSettings[`wawe${n}Length`],
                startDot,
                scale
            );
        }

        lineData.wawes[`wawe${n}Data`] = waveData;
        linesGroup[`wawe${n}`].setData(waveData);
    }
}

function renderLevel(dataGraph, setting, linesGroup, scale) {
    const level = setting.level1Settings;

    if (!level.level1Visibility) {
        linesGroup.level1.setData([]);
        return;
    }

    const candle = dataGraph[setting.dots[level.level1Dot].value];
    const price = level.level1DirectionUp ? candle.close : candle.open;

    linesGroup.level1.setData(
        createHorizontalLine(candle.time, price, level.level1Length * scale)
    );
}

function renderFibonacci(dataGraph, setting, lineData, linesGroup, scale) {
    const fib = setting.fibanachiSettings;

    createFibanachiLines(
        fib.fibanachiVisibility,
        true,
        linesGroup,
        lineData.fibanachi,
        dataGraph,
        setting.dots[fib.fibanachiStart].value,
        setting.dots[fib.fibanachiEnd].value,
        fib.fibanachiLength,
        scale
    );
}

function renderLinesGroup(dataGraph, lineSetting, lineData, linesGroup, isActive, scale) {
    renderWaves(dataGraph, lineSetting, lineData, linesGroup, scale);
    renderLevel(dataGraph, lineSetting, linesGroup, scale);
    renderFibonacci(dataGraph, lineSetting, lineData, linesGroup, scale);
}


const stepOf = (interval) => globalSettingByInterval[interval].stepBetweenChart;

// кнопки "показати/сховати" лінії старшого таймфрейму
const HIGHER_TF_BUTTONS = {
    "5m": graph5mVis,
    "15m": graph15mVis,
    "30m": graph30mVis,
    "1h": graph1hVis,
};

function refreshDotsUI() {
    initStateFromDots();
    updateAllUI();
    updateAllMarkers();
}

function renderCurrentInterval() {
    renderLinesGroup(
        klinesData[currentInterval],
        localSettingByInterval[currentInterval],
        localRenderDataByInterval[currentInterval],
        main.linesGroupByInterval[currentInterval],
        true,
        1
    );
}

function renderHigherTimeframes() {
    const currentStep = stepOf(currentInterval);

    for (const interval of Object.keys(globalSettingByInterval)) {
        if (interval === currentInterval) continue;

        const linesGroup = main.linesGroupByInterval[interval];
        const renderData = localRenderDataByInterval[interval];
        const isHigher = stepOf(interval) > currentStep;
        const isHidden = HIGHER_TF_BUTTONS[interval]?.classList.contains("active");

        if (isHigher && !isHidden) {
            renderLinesGroup(
                klinesData[interval],
                localSettingByInterval[interval],
                renderData,
                linesGroup,
                false,
                stepOf(interval) / currentStep
            );
        } else {
            // нижчі за поточний або сховані кнопкою
            clearlinesGroup(linesGroup, renderData);
        }
    }
}

// ховає кнопки тих таймфреймів, які не старші за поточний
export function updateHigherTfButtons() {
    const currentStep = stepOf(currentInterval);
    for (const [interval, button] of Object.entries(HIGHER_TF_BUTTONS)) {
        button.hidden = stepOf(interval) <= currentStep;
    }
}

calculateButton.addEventListener("click", () => {
    onIntervalChange(currentInterval);
    const setting = localSettingByInterval[currentInterval];

    if (autoPlac.checked) {
        autoPlacement(setting.startDot, setting.dots, klinesData[currentInterval], zigzag.points);
    }

    refreshDotsUI();

    renderHigherTimeframes();
    renderCurrentInterval();

    if (autoSorting.checked) {
        autoSort(setting.dots, localRenderDataByInterval[currentInterval], setting.startDot);
        refreshDotsUI();
        renderCurrentInterval();
    }

    // createPivotPointLines(PivotPointStatus, renderSettings.pivotPointLength, PivotPointRegim);
});

// обнулення всіх ліній і хвиль
clearButton.addEventListener("click", () => {
    clearLine();
});

// обнулення всіх ліній і хвиль
reloadButton.addEventListener("click", () => {
    onIntervalChange(currentInterval);
});

function clearlinesGroup (line, data) {
    // line.zigzagLine.setData([]);

    line.wawe1.setData([]);
    line.wawe2.setData([]);
    line.wawe3.setData([]);
    line.wawe4.setData([]);
    line.wawe5.setData([]);

    line.level1.setData([]);

    createFibanachiLines(false, true, line, data);

}

export function clearLine () {
    main.zigzagLineClassic.setData([]);
    main.zigzagLineDownTrend.setData([]);
    main.zigzagLineUpTrend.setData([]);

    clearlinesGroup(main.linesGroupByInterval["1m"], localRenderDataByInterval["1m"].fibanachi);
    clearlinesGroup(main.linesGroupByInterval["5m"], localRenderDataByInterval["5m"].fibanachi);
    clearlinesGroup(main.linesGroupByInterval["15m"], localRenderDataByInterval["15m"].fibanachi);
    clearlinesGroup(main.linesGroupByInterval["30m"], localRenderDataByInterval["30m"].fibanachi);
    clearlinesGroup(main.linesGroupByInterval["1h"], localRenderDataByInterval["1h"].fibanachi);
}