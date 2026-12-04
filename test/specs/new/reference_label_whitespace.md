---
gfm: true
renderExact: true
---

[case0a b] [case0a b]

[case0a b]: /ascii
[case0a b]: /distinct

---

[x][case1a b] ![alt][case1a b]

[case1a b]: /distinct
[case1a b]: /ascii

---

[case2a b][] [case2a b][]

[case2a b]: /distinct
[case2a b]: /ascii

---

*[foo*][case3a b]

[case3a b]: /ascii

---

*[foo*][case4a b]

[case4a b]: /distinct

---

[case5a b] [case5a b]

[case5a b]: /ascii
[case5a b]: /distinct

---

[x][case6a b] ![alt][case6a b]

[case6a b]: /distinct
[case6a b]: /ascii

---

[case7a b][] [case7a b][]

[case7a b]: /distinct
[case7a b]: /ascii

---

*[foo*][case8a b]

[case8a b]: /ascii

---

*[foo*][case9a b]

[case9a b]: /distinct

---

[case10a b] [case10a b]

[case10a b]: /ascii
[case10a b]: /distinct

---

[x][case11a b] ![alt][case11a b]

[case11a b]: /distinct
[case11a b]: /ascii

---

[case12a b][] [case12a b][]

[case12a b]: /distinct
[case12a b]: /ascii

---

*[foo*][case13a b]

[case13a b]: /ascii

---

*[foo*][case14a b]

[case14a b]: /distinct

---

[case15a b] [case15a﻿b]

[case15a b]: /ascii
[case15a﻿b]: /distinct

---

[x][case16a﻿b] ![alt][case16a b]

[case16a﻿b]: /distinct
[case16a b]: /ascii

---

[case17a﻿b][] [case17a b][]

[case17a﻿b]: /distinct
[case17a b]: /ascii

---

*[foo*][case18a﻿b]

[case18a b]: /ascii

---

*[foo*][case19a﻿b]

[case19a﻿b]: /distinct

---

[case20a b] [case20ab]

[case20a b]: /ascii
[case20ab]: /distinct

---

[x][case21ab] ![alt][case21a b]

[case21ab]: /distinct
[case21a b]: /ascii

---

[case22ab][] [case22a b][]

[case22ab]: /distinct
[case22a b]: /ascii

---

*[foo*][case23ab]

[case23a b]: /ascii

---

*[foo*][case24ab]

[case24ab]: /distinct

---

[case25a b] [case25ab]

[case25a b]: /ascii
[case25ab]: /distinct

---

[x][case26ab] ![alt][case26a b]

[case26ab]: /distinct
[case26a b]: /ascii

---

[case27ab][] [case27a b][]

[case27ab]: /distinct
[case27a b]: /ascii

---

*[foo*][case28ab]

[case28a b]: /ascii

---

*[foo*][case29ab]

[case29ab]: /distinct

---

[x][ascii 	 b] [x][ascii
 b]

[ascii b]: /ascii

---

[ case30 ] [case30]

[ case30 ]: /distinct
[case30]: /ascii

---

[ case31 ] [case31]

[case31]: /ascii

---

[ case32 ] [case32]

[ case32 ]: /distinct

---

[ case33 ] [case33]

[ case33 ]: /ascii

---

[	case34	] [case34]

[	case34	]: /ascii

---

[ case35 ] [case35]

[ case35 ]: /distinct
[case35]: /ascii
