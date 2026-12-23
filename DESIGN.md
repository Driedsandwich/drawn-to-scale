# Drawn to Scale

The page measures how far a bar chart stretches the numbers behind it.

## Comparison

- Show the original chart image at its natural proportions. Where the plot
  boundary and measured baseline agree, fit the redraw to the same plot
  dimensions, baseline and bar positions. The original stays fixed as the
  redraw’s axis changes.
- Use the measured bar rectangles and calibrated readings as an overlay.
  When no usable scale is available, keep the image visible and offer typed
  axis values. Clickable position marks have keyboard equivalents.
- Center the original Lie Factor, its calculation and the two compared bars.
  Show the factor to one decimal and use enough percentage digits for the
  displayed division. Keep the full numerical readings in the original and
  live redraw arithmetic tables.

## Colour and contrast

| Hex | Role |
| --- | --- |
| `#FFFFFF` | Page and redraw ground, label backing, outline halo and primary button text |
| `#F2F4F5` | Factor panel, chart headings and inactive slider track |
| `#171E22` | Titles, body text, bar readings and factors |
| `#4B575F` | Secondary copy and axis labels |
| `#35434B` | Axis rails and file control focus |
| `#CBD2D6` | Panel edges and section dividers |
| `#DDE2E5` | Unlabelled grid guides |
| `#78868E` | Input and slider edges |
| `#155FBE` | Measured outlines, manual marks, slider, primary actions and fallback bar fill |
| `#104B99` | Primary action hover |

Drafting blue gives the measurements and the controls that change them a
consistent accent. It reaches 6.15:1 on white and 5.58:1 on the neutral panel.
A white halo keeps the blue outlines visible on dark or similarly coloured
bars. The redraw preserves each source fill that reaches 3:1 against white.
Readings, bar position and visible outlines identify the marks independently
of colour.

Text pairings reach at least 5.58:1, and input and slider edges reach at least
3.40:1. Keyboard focus has a 3 px outline. Forced colours use system text,
axis and focus colours. Reduced motion takes the axis straight to zero.

## Type and spacing

- Use system sans with system monospace for the equation. Body text is 16 px,
  the introduction 18 px, section headings 22 px, and the page title 32–40 px.
  Factors and readings use tabular figures. Bar readings are heavier than ticks.
- Use a 4 px spacing step. Below 760 px the original image, factor and redraw
  form one column.

## Screenshot review

- Clipped the image to the panel’s rounded corners and balanced the factor’s
  explanatory lines after viewing desktop and mobile.
- Shortened the manual action to fit on one line in the center panel. The
  disclosure below keeps the full wording and the coordinate fields.
