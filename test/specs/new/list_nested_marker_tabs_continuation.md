---
gfm: false
renderExact: true
---
- parent
  -	child

    continuation

---

1. parent
   1.	child

       outside

---

- parent
  -		-	code

---

- ~~~
  -	code
  ~~~

    > 1.	child
    >
    >   	continuation

---

1. parent
   -	1.	child
       ===

---

- parent
  -	child
    1.
after

---

> - parent
>   -	child
>
>       continuation
