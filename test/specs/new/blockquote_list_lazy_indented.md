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
