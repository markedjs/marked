- a
  [foo
  # bar]: /url
  b
  ===

---

- a
  [foo]: /url "

  bar"
  b
  ===

---

- a
  [foo]: /url "
  > q"
  b
  ===

---

- a
  [foo]: /url
      code1

      code2
  b
  ===
