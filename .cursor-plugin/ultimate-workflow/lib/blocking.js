'use strict';

// Which finding of a review blocks (rule 30 of memory/holds.md). One rule for the commit check and for the review of
// the unattended run, which has this section pasted in.

// @@section blocking-finding
// A finding is let through only when it is known not to be high on one of the two scales. A missing or unknown value
// blocks: a broken finding is never counted as passed.
const NOT_HIGH = ['medium', 'low']
const blocking = (f) => !NOT_HIGH.includes(f.confidence) && !NOT_HIGH.includes(f.severity)
// @@end blocking-finding

module.exports = { blocking };
