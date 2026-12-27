---
gfm: false
renderExact: true
---
> foo
> 	2.	bar

> `foo
> 	2.	bar`

> <pre>
> 	- 	foo
> </pre>

> <div>
> 	- 	foo
> </div>

> <!--
> 	- 	foo
> -->

> <script>
> 	- 	foo
> </script>

> <pre>
> 	- 	foo
> </pre>
> 	- item

> 	- ~~~
> 	  	code
> 	  ~~~
> 	- next

> - `a
> 	  word
>   end`

> foo
> ===
> <span>
> 	- 	bar
> </span>

> - # heading
> <span>
> 	- 	bar
> </span>

> - ~~~
>   code
>   ~~~
> <span>
> 	- 	bar
> </span>

> - heading
>   # something
> <span>
> 	- 	bar
> </span>

> - >     code
> <span>
> 	- 	bar
> </span>

> - -     code
> <span>
> 	- 	bar
> </span>

> 	- a
> 	   # not heading
> 	<span>
> 	- bar
> 	</span>

> 	- a
> 	      # not heading
> 	<span>
> 	- bar
> 	</span>

> - a
>   - b
>   -
> <span>
> 	x
> </span>

> - a
>   >
> <span>
> 	x
> </span>

> intro
continued
> - a
>   - b
>   -
> <span>
> 	x
> </span>

> - root
>   - a
>     - b
>     -
>   <span>
>   	x
>   </span>
>
> outside

> - a
>   >
> <span>
> ~~~
> </span>
>
> 	- next
