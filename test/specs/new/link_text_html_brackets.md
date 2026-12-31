---
gfm: false
---
[a <span title="]">b</span>](/1)

[a <span title="[">b</span>](/1)

[a <span title="](bad)">b</span>](/1)

[a <!-- ] --> b](/1)

[a <!-- [ --> b](/1)

[a <? ] ?> b](/1)

[a <![CDATA[ ] ]]> b](/1)

![a <span title=']'>b</span>](/1)

![a <span title='['>b</span>](/1)

![a <https://example.com/]> b](/1)

![a <https://example.com/[> b](/1)

[a <span title="]">b</span>][ref]

[a <span title="[">b</span>][ref]

[a <span title="][fake]">b</span>][ref]

![a <span title=']'>b</span>][ref]

[a <span title="]">![img](/x]y)</span>](/1)

[a <span title="]">[inner](/2)</span>](/1)

[a <span title="]">b</span>](/1 "tip")

[a <span title="](bad)">

[a <span title="][ref]">

[a \<span title="]">b</span>](/1)

[a <span title="]">b]c](/1)

[a <span title="[">b]c](/1)

[![<span title=']'>](/1)

[![<span title=']'>][ref]

[ref]: /ref
[fake]: /fake
