---
gfm: false
renderExact: true
---
> 	- a
	# heading
c

> 	- a
	---
c

> 	- a
	~~~
c

> 	- a
	# heading
> 	- b

> 	- a
	foo
> 	  # h
	bar
baz

> 	- a
b
> 	  ~~~
> 	  code
> 	  ~~~
	foo

> 	- a
b
> 	  ===
	foo

> x	y
> - a
b
>   <div>
>   body</div>
    foo
bar

> - a
b
>   # h
>       code
	foo

> - a
b
>   - t
>     ===
	foo

> - a
b
>   text
>       code
	foo

> - a
b
>   - text
>   ===
	foo

> 	- a
b
> 	-     code
    foo
bar

> 	- a
b
> 	- -     code
	foo
