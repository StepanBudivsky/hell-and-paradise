import { changeTextStatus, createHorizontalLine } from "../../render.js";
import {
    fibanachi_0Text, fibanachi_23Text, fibanachi_38Text, fibanachi_50Text, fibanachi_61Text,
    fibanachi_78Text, fibanachi_100Text, fibanachi_161Text, fibanachi_261Text, fibanachi_423Text,
} from "../../main.js";

// функція, а не константа: main.js і render.js імпортують одне одного,
// тому тексти можна читати лише під час виклику, а не при завантаженні модуля
function getFibLevels() {
    return [
        { key: "fibanachi_0",   ratio: 0,     text: fibanachi_0Text },
        { key: "fibanachi_23",  ratio: 23.6,  text: fibanachi_23Text },
        { key: "fibanachi_38",  ratio: 38.2,  text: fibanachi_38Text },
        { key: "fibanachi_50",  ratio: 50,    text: fibanachi_50Text },
        { key: "fibanachi_61",  ratio: 61.8,  text: fibanachi_61Text },
        { key: "fibanachi_78",  ratio: 78.6,  text: fibanachi_78Text },
        { key: "fibanachi_100", ratio: 100,   text: fibanachi_100Text },
        { key: "fibanachi_161", ratio: 161.8, text: fibanachi_161Text },
        { key: "fibanachi_261", ratio: 261.8, text: fibanachi_261Text },
        { key: "fibanachi_423", ratio: 423.6, text: fibanachi_423Text },
    ];
}

export function createFibanachiLines(status = true, haveText = true, lines, data, dataGraph = [], dotStart = 0, dotEnd = 0, lenFibo = 0, scaleTime = 1) {
    const levels = getFibLevels();

    // сховати й обнулити
    if (!status) {
        for (const { key, text } of levels) {
            lines[key].setData([]);
            data[key] = 0;
            if (haveText) changeTextStatus(text, false);
        }
        return null;
    }

    // відрисовка
    const firstDot = Math.min(dotStart, dotEnd);
    const secondDot = Math.max(dotStart, dotEnd);

    let firstLineValue = dataGraph[dotStart].low;
    let secondLineValue = dataGraph[dotEnd].high;
    let step = (secondLineValue - firstLineValue) / 100;

    if (dataGraph[dotStart].high > dataGraph[dotEnd].high) {
        firstLineValue = dataGraph[dotStart].high;
        secondLineValue = dataGraph[dotEnd].low;
        step = (firstLineValue - secondLineValue) / 100 * -1;
    }

    const lenBetween = (secondDot - firstDot) * scaleTime + lenFibo * scaleTime;
    const lineTime = dataGraph[firstDot].time;

    for (const { key, ratio, text } of levels) {
        data[key] = firstLineValue + step * ratio;
        lines[key].setData(createHorizontalLine(lineTime, data[key], lenBetween));
        if (haveText) changeTextStatus(text, true, data[key]);
    }
}