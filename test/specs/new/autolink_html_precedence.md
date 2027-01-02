---
gfm: false
---
a <!foo@example.com> b

a <!--foo@example.com> *bar* -->

a <?foo@example.com> *bar* ?>

*a <!--foo@example.com>* -->

*a <?foo@example.com>* ?>

[a <!--foo@example.com>](/url) -->

[a <?foo@example.com>](/url) ?>

[a <!--foo@example.com>][ref] -->

![a <!foo@example.com>](/img.png)

![a <!--foo@example.com>](/img.png) -->

a <!notanemail> b

a <!-- not an email --> b

a <?php echo 1; ?> b

[a <!--not-an-email>](/url) -->

[a <?not-an-email>](/url) ?>

<!foo@example.com>

<!--foo@example.com> -->

<?foo@example.com> ?>

[ref]: /url
