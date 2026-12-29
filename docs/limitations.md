# Prototype limitations

[Back to the README](../README.md)

The real app is a prototype that runs only locally and uses real bank data through Plaid Production; only the [demo](demo.md), which uses made-up data, is hosted. Connections and payoff plans are stored in Postgres and survive restarts. Account actions (connect, refresh, disconnect, save plan) for one user run one at a time; the lock expires after 90 seconds, so an action that runs longer could overlap another.

Loading your connections, saved plan, or a card's statements gives up after 30 seconds and shows that section's error; balance changes are hidden instead. Actions that call Plaid (connect, refresh, disconnect) and saving a plan have no time limit, since a real refresh can take a while.

If `TOKEN_ENCRYPTION_KEY` changes or is lost, stored tokens can't be decrypted. Refresh then marks those connections with an error, and **Disconnect** removes them from Snowball with a warning that they couldn't be revoked at Plaid; remove leftover Items through the Plaid Dashboard or API. If saving a newly linked connection fails, Snowball revokes it at Plaid and asks you to try again.

Debt fields depend on the institution. Missing values display as “Not provided”; zero is preserved. The total owed sums only returned USD balances and shows how many cards are included. After a refresh error, it can include previously fetched data. Refreshing does not guarantee live institution data; the timestamp records when this app fetched details.

Reconnecting the same institution can create duplicate Items/cards and double-count balances. Disconnect the earlier connection first. Returning from an OAuth bank in a different tab or browser can't resume Link; connect again from the Cards page. A bank connected before Snowball asked for transactions and statements must be disconnected and connected again to share them, which also removes its balance history. Snowball lists and opens statements but doesn't read them yet, and plans a 0% promo rate as lasting until the bank reports a new rate. Automatic refresh happens only while Snowball is open, since the real app runs locally, and the scheduled pace check runs only when something calls its route while the server is up; Plaid webhooks, account deletion, issuer-specific minimum-payment formulas, and payment scheduling are future work.
