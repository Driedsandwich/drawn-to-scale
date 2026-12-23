# Drawn to Scale: demo video script
<!-- language: en -->
<!-- target_seconds: 140 -->
<!-- pace_min: 100 -->
<!-- pace_max: 150 -->

## S01: Two bars that differ by 17 percent
- Seconds: 15
- Narration:
  The shortest bar is fifty-two and the tallest is sixty-one. In this chart the tall one looks more than five times as high. The numbers differ by seventeen percent.
- On-screen text:
  52 → 61 / +17%
- Sources:
  sample 07: bars 56 and 310 px
- Must-keep conditions:
- Screen action:
  Page open on the first example, the original on the left.

## S02: The factor is one division
- Seconds: 25
- Narration:
  The page measures the bars and reads the axis. It divides the percent change in height by the percent change in the numbers. The answer here is about twenty-six. Edward Tufte named this measure the Lie Factor.
- On-screen text:
  change drawn ÷ change in numbers = 26.2
- Sources:
  engine result, sample 07
- Must-keep conditions:
- Screen action:
  Point at the line of arithmetic under the factor.

## S03: Moving the axis changes only the picture
- Seconds: 27
- Narration:
  On the right are the same four numbers. I move the start of the axis from fifty down to zero. The bars settle and the factor falls to one. The numbers are unchanged.
- On-screen text:
  Axis starts at 50 → 0 / Lie Factor 26.2 → 1
- Sources:
  engine result
- Must-keep conditions:
- Screen action:
  Drag the slider slowly, then let the button play it once.

## S04: An unreadable axis gets no answer
- Seconds: 24
- Narration:
  When it cannot read the axis, it does not guess. I click three marks on the axis and type their values, fifty, fifty-six and sixty. The bars are measured from there.
- On-screen text:
  No answer yet / Type three axis values
- Sources:
  manual path; third tick needed when all values are positive
- Must-keep conditions:
- Screen action:
  Load the unreadable example. Place three marks. The factor appears.

## S05: It misread 4 of 240 test charts
- Seconds: 26
- Narration:
  I drew two hundred and forty charts it had not been tuned on. It read one hundred and seventy, gave no answer for sixty-six, and misread four. It never reported a cut axis on a chart that starts at zero.
- On-screen text:
  170 read / 66 no answer / 4 misread / 240 matplotlib charts
- Sources:
  RESULT.md seeds 62831 and 91463; seed 314159
- Must-keep conditions:
- Screen action:
  A plain table with the four counts.

## S06: A high factor says nothing about intent
- Seconds: 23
- Narration:
  These charts were drawn by software. I have not measured it on published charts. It handles simple bars in one series. A cut axis can be the right choice, and the factor does not tell you why it was cut.
- On-screen text:
  Simple bars, one series / Not tested on published charts
- Sources:
  LIMITS.md
- Must-keep conditions:
- Screen action:
  Return to the two charts side by side.
