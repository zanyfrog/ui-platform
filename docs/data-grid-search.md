# Data Grid text search

In the Page Designer, select a configured Data Grid and open its Data Grid columns settings. Load the Dataset fields, enable search, choose one or more text columns, set a placeholder, and apply the settings. Save the Page before testing its runtime. The field choices come from the Grid's protected Dataset query; the saved configuration uses permanent Dataset field identities.

The runtime searches for a literal substring in any selected field. Matching is case-insensitive using JavaScript Unicode lowercasing; it is not locale-specific full-text search. Search accepts at most 128 characters and eight fields. Clearing the search removes only its search condition. Existing saved query constraints, equality filters, ordering and limits remain in effect. An empty result is shown by the Grid's empty state.

The released runtime resolves configured field identities against the current authorized applied schema and performs the protected Dataset read. An unavailable, non-text or unauthorized field causes the operation to be refused. Search does not grant field or record access. Dataset connection and the user's runtime session must already be valid.

Current scope: searchable fields must be displayed Grid columns. Search does not provide stemming, ranking, wildcard operators or a full-text index. Combination with action-level dynamic filters is not supported.
