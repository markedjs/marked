---
gfm: true
renderExact: true
---
| Left | Center | Right |
|	:---	|	:---:	|	---:	|	
| A | B | C |

First | Last
:---	|	---:	
D | E

| A | B |
	| :---: | ---: |
| C | D |

| E | F |
| :--	-: | ---: |
| G | H |

| I | J |
| :---: | ---: |
| K | L |

foo
| A | B |
|	---	|	---	|
===

a
-	| 

|	
--

foo
|	
-

|	-
--

A | B
--	| -

A | B
--	|
===

a
|--|--|
|	-	|-|

1. A | B
--	| -
2. A | B
   --	| -

- - A | B
--	| -
- -	A | B
--	| -

1. 1.	A | B
--	| -
2. - A | B
  --	| -
3. - A | B
     --	| -

- 1.	A | B
      --	| -

> - A | B
  --	| -
> - X | Y
>   --	| -

1. - foo
     A | B
  --	| -

- - - foo
      A | B
  --	| -

> 1. - foo
>      A | B
  --	| -

- 1.	foo
      A | B
      --	| -

***

- 1. foo
  2.	A | B
      --	| -
  3.	X | Y
        --	| -

***

- ```
  1.	A | B
      --	| -
  ```

***

- -	foo

      A | B
  --	| -

***

1. - ```
     code
     ```

   A | B
  --	| -

***

1. > foo

      A | B
  --	| -

***

1. 10. foo

     A | B
  --	| -

***

1. - foo
   # heading
   A | B
  --	| -

***

1. - foo
   ---
   A | B
  --	| -

***

1. -     A | B
  --	| -

***

1. >     A | B
  --	| -

***

- > 1.	A | B
  >     -- | -

  X | Y
  -- | -

***

> first
A | B
--	| -

***

> first
> A | B
> --	| -

***

- > > 1.	A | B
  > >     --	| -

***

- 1.	foo
      A | B
        --	| -

***

- A | B
--	| -

  A | B
  --	| -

***

1. - ~~~
     code
     ~~~

       A | B
  --	| -

***

1. -     code
         more
       A | B
  --	| -

***

- - # heading
      A | B
--	| -
