# Scriptsold, rules for Claude Code

## Test accounts (row 7620, Saul 2027-01-02; the same words in every repo)
- THE RULE (Saul 2027-01-02, row 7620): sign in as osaka.saul+test-scriptsold@gmail.com. Make a new account only when the walk is about signing up, at most one per walk, address osaka.saul+walk-r<row>@gmail.com, and remove it in the last step of the same row, also when the walk fails. Never ask Saul to make one by hand. A new permanent account needs a line in this file: who uses it and why.
- Before any account is removed: search the code, the database functions and the tests in every repo for its id, its address AND for the mark on it (is_test, synthetic_buyer, "the oldest test account"). On 2 January 2027 the robot buyer of FoxPlug was removed because only its address was searched. Look also for payment rows that count as real once the account is gone.
- Accounts live in D1 (table subscribers). The product's own deletion (src/api/account.js) forgets the table runtime_signals and purchases by address.
- PERMANENT here, never removed: hello@scriptsold.com, osakasaul@gmail.com, osaka.saul+test-scriptsold@gmail.com.
