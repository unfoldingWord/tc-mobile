# Unreleased

User-facing changes since the last promotion to staging. A PR that changes
what a tester or facilitator sees adds a line here, under the heading that
fits, and cites its PR number. The `chore(release)` PR moves this block into
its body and empties it.

## Added

- Templates: all 66 books of the Bible are now in the Template Library,
  after Open Bible Stories. Starting a book from one lays out its chapters,
  each divided into numbered segments where the dataset divides its
  passages. The books come from the Bible Passages dataset's v0.1.0 release,
  credited in Menu (≡) → About & licenses. Its English segment titles come
  with them but are not shown yet (#2051). Cost: the app's first download grows by
  about 0.4 MB (about 13%), and it keeps about 2.7 MB more on the phone for
  working offline. Opening the Template Library reads all 66 the first time;
  how long that takes on a slow Android phone has not been measured yet
  (#1797).

## Changed

- The version stamp moved from the bottom of the Books screen into Menu (≡) → About (#2001).
- A new install now opens in the light theme, after a dark first moment on
  its very first launch. Phones that already have the app keep the theme
  they have, dark unless someone switched it (#1999).
- The installed app is now named translationCore Mobile under its icon on Android and iPhone, so searching the phone for "translation" finds it (#1998).
- iPhone: the microphone prompt, shown the first time you record, now names
  translationCore Mobile, the same name as under the icon, in English and in
  each of the app's languages. Before, it said tC Mobile. The Chinese
  prompt now uses the wording common iPhone apps use (#2009).
- New book: the name box starts empty, with the word "Book" in the phone's
  language as a hint, instead of "Book 001". A book left unnamed still shows
  as "Book 001", "Book 002" and so on (#2000).
- Android, with a screen reader: after a share, the Share buttons now say
  the phone can't tell whether the last share went through, and that you
  can tap to share again if it didn't. Before, they said the last attempt
  "wasn't confirmed", which sounded like it had failed (#2026, #1975).
- The startup screen on Android and iPhone is now always light, with the
  app's logo in the middle, even when the phone is in dark mode. Before, it
  could be dark in front of a light app, and older Android phones and the
  iPhone showed a placeholder picture instead of the logo (#1975).

## Fixed

- The steps for turning the microphone back on now tell you to find
  translationCore Mobile in your phone's Settings, the name the phone shows
  for the app, instead of tC Mobile. A browser that can't share a book or
  your work now points to the translationCore Mobile app by that name too
  (#2039).
- On an Android phone whose System WebView is too old to run the app, the
  screen that asks for the update now shows its sentence in the phone's language (every
  language the app is live in) and names the app translationCore Mobile, as
  it appears under the icon. The translations are machine drafts awaiting a
  reader (#1953).
- The problem report (Books menu ≡) now keeps one row for a problem that
  happens again and again in a row, with how many times and when it last
  happened, instead of a new row each time. A long run of one problem no
  longer pushes out the earlier rows that show how it started, and the
  number on ≡ counts that problem once (#1233).
- Android: the strips behind the phone's status bar and navigation bar now
  follow the app's light or dark theme, instead of the phone's own setting.
  On some phones the dark theme showed a light band at the top and the
  bottom of the screen (#2015).
- The Books menu button (≡) now says the same number of problems as the problem report it opens. Before, the button could say 3 while the report said 6 (#1975).

## Removed

## Security
