# Vibrations oral simulator

**Live site: https://hassan-emad.github.io/vibrations-oral/**

A practice site for the Mechanical Vibrations oral exam, made for the 3rd-year Mechanical Design & Production class at Zagazig University. It covers Dr. Abdullah Kabeel's part of the course (single-degree-of-freedom systems, following Rao's *Mechanical Vibrations*).

The oral is multiple choice (a, b, c) and true/false, so the site drills exactly that format. Every answer comes with a short explanation in English and in Arabic.

## What's inside

- 40 questions from Dr. Kabeel's previous oral exams, including the full 2024–25 paper
- 60 true/false questions
- 58 multiple-choice questions, 6 of them based on response plots
- 24 fill-in-the-blank flashcards for definitions
- Lectures 1 to 4: fundamentals and system elements, free undamped vibration, damped free vibration, harmonically excited vibration

## Modes

| Mode | How it works |
| --- | --- |
| Past exams | Start here. The questions from previous orals in their original order, with the answer and the reason after each one. Where the key on the paper looks doubtful, a note explains it. |
| Practice | Answer and see right away if you were correct, with the reason in English and Arabic. |
| Exam simulation | A countdown on every question (15 to 90 s, default 30 s) and no feedback until the end. Then you get your score, time, score per lecture, and a review of your mistakes. You can also sit the 2024–25 past paper as it was: 9 true/false then 11 multiple choice, 20 minutes in total, scored out of 20. |
| Weak questions | Only the questions you got wrong before. A question leaves the list after two correct answers in a row. |
| Flashcards | Fill-in-the-blank definitions. Tap to flip, then mark whether you knew it. |

You can filter by question type, lecture and number of questions. Questions and options are shuffled every round.

Your progress (answers, accuracy, weak list) is saved in your browser on your own device. Nothing is sent anywhere and there is no sign-in.

On a computer you can use the keyboard: `1` `2` `3` or `A` `B` `C` for options, `T` / `F` for true/false, `Enter` for the next question.

## Found a mistake?

If a question, answer or explanation looks wrong, open an issue in this repo with the question number (for example `MC12`, `TF30` or `PAST18`), or tell me in the class group.

To link a classmate straight to a question, add `?q=` and the question id to the link, for example
`https://hassan-emad.github.io/vibrations-oral/?q=MC12`.

## Running it locally

It's a plain static site (HTML, CSS and JavaScript, no build step). The questions are loaded from `questions.json`, so it needs to be served rather than opened as a file:

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Files

```
index.html        page layout
style.css         styles, light and dark theme
app.js            quiz logic, timer, saved progress
questions.json    all questions, answers and explanations
figures/          the plots used in the figure questions
```

Each question in `questions.json` has an id, its lecture number, the text, the answer, and `why` / `why_ar` for the English and Arabic explanations. Past-exam questions (`pastExam`) also carry their group on the paper and, where needed, a `note` about the printed key. Math is written in LaTeX between `$...$` and rendered with [KaTeX](https://katex.org).

Good luck in the oral.
