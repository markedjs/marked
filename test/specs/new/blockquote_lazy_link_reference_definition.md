> [title]: /url
"title"
> [title]

> [destination]:
/url
> [destination]

> [destination-title]:
/url
"title"
> [destination-title]

> [not-a-title]: /url
not a title
> [not-a-title]

>   [indented]: /url
"indented title"
> [indented]

> [setext-eq]:
===
> [setext-eq]

> [setext-dash]:
--
> [setext-dash]

> > [nested]: /url
"nested title"
> > [nested]

> > > [triple-nested]: /url
"triple title"
> > > [triple-nested]

> > [nested-outside]: /url
"outside title"

[nested-outside]

> para
>
> [after-para]: /url
"after para"
> [after-para]

>
> [after-blank]: /url
"after blank"
> [after-blank]

> # heading
> [after-heading]: /url
"after heading"
> [after-heading]

> [first-def]: /a
> [second-def]: /b
"second title"
> [first-def] [second-def]

> [multi-title-2]: /url
"line 1
line 2"
> [multi-title-2]

> [multi-title-3]: /url "line 1
line 2
line 3"
> [multi-title-3]

> [multi
label]:
/url
> [multi label]

> [multi
lazy
label]: /url
> [multi lazy label]

> [outer-first]: /first
>
> > [inner-lazy]: /url
"inner title"
> > [inner-lazy] [outer-first]

> [dup]: /first
> [dup]: /second
"dup title"
> [dup]

> - [in-list]: /url
"list title"
> - [in-list]

> [unbalanced]:
/url(bad
> [unbalanced]
