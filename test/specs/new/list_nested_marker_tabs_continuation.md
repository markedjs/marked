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

---

> - parent
>   -	child
>
>     - continuation

---

   - a
       -	code
    1. foo

---

   10. a
         1.	code
     1. foo

---

   10. a
         1.	-	code
     - bar

---

100. a
     -	 - code
    - foo

---

   10. a
         1.	code | here
     # foo

---

   - a
       -	>  >	1.	code
    ===

---

   - a
     -	 - code
     bar
    1. foo

---

   10. a
          -	> 100.	code
       bar
     1. foo

---

   10. a
         1.	code | here
       bar
     # foo

---

   - a
      1.	-	code | here
    ===

---

   10. a
         1.	code
bar | baz
     # foo

---

   - a
     -	  > 		code
    # foo
