---
renderExact: true
---
> - j
    - t

> - j
	- t

> - a
b
    - c

> 1. a
    - b

> - a
    1. b

> - a
    - b
    - c

> > - j
    - t

> > - j
>     - t

> - a
>   - b
    - c

> - j
>     - t

> - j
    # h
    > q
    ---
    ===
    ```

> -
    - t

> - # h
    - t

> - ```
>   code
>   ```
    - t

> -     code
    - t

> - a
>
>   b
    - c

> - > q
    - t

> - > q
>   >
    - t

> - [ ] j
    - t

> - [ ] a
>
> - [x] b
    - c

> - [a]: /b
    [b]: /c
    - d

[a] [b]

> - *j
    - t*

> - j
    - t
- u

> - [m1]:
/u1

> - [m2]:
    /u2

> - [m3
y]: /u3

> - [m4
    y]: /u4

> - [m5]:
/u5
"t5"

> - [m6]: /u6
    "t6"

> - [m7]: /u7
    "multi
    line"
    - after

> - [m8]: /u8 "unclosed
    still"

> - [m9]: /u9
    "t9"
    [m10]: /u10
    - rest

> - >   [m11]:
    /u11

> - [ ] [m12]:
    /u12

[dup1]: /first

> - [dup1]: /second
    "ignored"

[dup2]: /same

> - [dup2]: /same
    "ignored"

> - [dup3]: /same2
>   [dup3]: /same2
    "ignored"

[m1] [m2] [m3 y] [m4 y] [m5] [m6] [m7] [m8] [m9] [m10] [m11] [m12] [dup1] [dup2] [dup3]

> > - [n1]: /nu1
    "t1"

> > - [n2]:
>     /nu2
    "t2"

> > > - [n3]: /nu3
    "t3"

[n4]: /outer

> > - [n4]: /inner
    "ignored"

> > - [n5]: /first
> > - [n5]: /second
    "ignored"

[n6]: /same

> > - [n6]: /same
    "ignored"

> > - [n7]: /same2
> >   [n7]: /same2
    "ignored"

> [n8]: /pre1
> > - [n8]: /inner1
    "ignored"

> [n9]: /pre2
> > - [n10]: /inner2
    "t10"

> - [n11]: /kept
> - # h
    lazy

> > [n12]: /mid
> > > - [n12]: /deep
    "ignored"

> - [n13]: /nu13
>   "unclosed
    still"
    [n14]: /nu14
    - rest

> - [n15]: /nu15
>   'unclosed
    still'

> - [n16]: /nu16
>   (unclosed
    still)

> - [n17]:
>   /nu17
>   "unclosed
    still"

[n18]: /outer

> - [n18]: /inner
>   "unclosed
    still"

> - [n19]: /nu19
>
>   "unclosed
    still"

> > - [n20]: /nu20
> >   "unclosed
    still"

[n1] [n2] [n3] [n4] [n5] [n6] [n7] [n8] [n9] [n10] [n11] [n12] [n13] [n14] [n15] [n16] [n17] [n18] [n19] [n20]

> - a
b 

> - a
b  

> - a
b	

> - a
    b  
    c 

> - a
    b  

> - [t1]: /tu1
"t"   
b 

> - [t2]: /tu2
    "t2"  

[t1] [t2]

> - [t3]: /tu3
    "t"	

> - [t4]:
    /tu4	

> - [t5]: /tu5
    [t6]: /tu6	

> - [t7]: /tu7
>   "unclosed
    still"	

[t3] [t4] [t5] [t6] [t7]

> > - [__proto__]: /u
    "t"

> > - [constructor]: /u
    "t"

> > - [toString]: /u
    "t"

[x][__proto__] [x][constructor] [x][toString]
