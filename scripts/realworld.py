"""Render a seeded matplotlib bar-chart corpus and its ground truth."""
import argparse
import json
from pathlib import Path
import random

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import StrMethodFormatter

STYLES = (
    "default", "ggplot", "seaborn-v0_8-whitegrid", "seaborn-v0_8-darkgrid",
    "dark_background", "fivethirtyeight", "bmh", "Solarize_Light2",
    "grayscale", "classic",
)


def render(rng, style, orientation, truncated, output, index, large):
    count = rng.randint(2, 7)
    # Sample distinct heights so the primary comparison is always defined.
    values = rng.sample(range(35, 101), count)
    floor = min(values) * rng.uniform(0.42, 0.88) if truncated else 0
    ceiling = max(values) + rng.uniform(5, 20)
    formats = ["integer", "decimal", "grouped", "scientific"]
    if truncated:
        formats.append("offset")
    number_format = rng.choice(formats)
    multiplier = {"integer": 1, "decimal": 0.01, "grouped": 1000,
                  "scientific": 1e6, "offset": 1}[number_format]
    offset = 1e6 if number_format == "offset" else 0
    values = [value * multiplier + offset for value in values]
    floor = floor * multiplier + offset
    ceiling = ceiling * multiplier + offset
    size = (8, 6) if large else (rng.choice([4.5, 5.5, 6.4, 8]), rng.choice([3.2, 4, 4.8, 6]))
    dpi = 200 if large else rng.choice([80, 100, 125, 150, 180])
    names = rng.sample(["North", "South", "East", "West", "Central", "Coast", "Metro", "Valley"], count)
    file = f"{index:03d}-{style}-{orientation}.png"

    with plt.style.context(style):
        figure, axes = plt.subplots(figsize=size, dpi=dpi)
        if orientation == "vertical":
            axes.bar(names, values)
            axes.set_ylim(floor, ceiling)
            axis = axes.yaxis
        else:
            axes.barh(names, values)
            axes.set_xlim(floor, ceiling)
            axis = axes.xaxis
        if number_format == "grouped":
            axis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
        elif number_format == "scientific":
            axes.ticklabel_format(axis=axis.axis_name, style="sci", scilimits=(0, 0))
        elif number_format == "offset":
            axes.ticklabel_format(axis=axis.axis_name, style="plain", useOffset=offset)
        if rng.random() < 0.7:
            axes.set_title(rng.choice(["Regional survey", "New orders", "Weekly totals"]))
        if rng.random() < 0.4:
            axis.set_label_text(rng.choice(["Volume", "Responses", "Units sold"]))
        figure.tight_layout()
        figure.savefig(output / file, dpi="figure")
        width, height = figure.canvas.get_width_height()
        transform = axes.transData.transform
        ticks = [
            {"pixel": float(height - transform((0, tick))[1] if orientation == "vertical" else transform((tick, 0))[0]),
             "value": float(tick), "label": label.get_text()}
            for tick, label in zip(axis.get_majorticklocs(), axis.get_majorticklabels())
            if floor <= tick <= ceiling
        ]
        scale_note = axis.get_offset_text().get_text()
        plt.close(figure)
    smallest = min(values)
    return {
        "file": file, "style": style, "orientation": orientation, "truncated": truncated,
        "width": width, "height": height, "dpi": dpi, "numberFormat": number_format,
        "baseline": floor, "values": values if orientation == "vertical" else values[::-1],
        "factor": smallest / (smallest - floor), "ticks": ticks, "scaleNote": scale_note,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", required=True, type=int)
    parser.add_argument("--count", type=int, default=80, help="Positive multiple of 40 (default 80)")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.count < 40 or args.count % 40:
        parser.error("--count must be a positive multiple of 40")
    args.output.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)
    cases = [(style, orientation, truncated) for style in STYLES
             for orientation in ("vertical", "horizontal") for truncated in (False, True)] * (args.count // 40)
    rng.shuffle(cases)
    charts = [render(rng, *case, args.output, index, index == 0) for index, case in enumerate(cases)]
    truth = {"seed": args.seed, "matplotlib": matplotlib.__version__, "charts": charts}
    (args.output / "truth.json").write_text(json.dumps(truth, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
