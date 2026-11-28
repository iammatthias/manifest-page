| bundle | minified B | gzip -9 B |
| --- | --- | --- |
| inspectLink with the pack | 69937 | 24579 |
| inspectLink with gzip JSON in its place | 49524 | 17126 |
| **the pack's cost** | 20413 | **7453** |
| of which dictionary 1 as a string literal | | 1791 |
| decodeLinkTransport alone (no verifier) | 32088 | 12367 |
| encodeLinkUrl and packAuthorPointer (Studio side) | 31799 | 12232 |

The DEFLATE encoder is in the reader bundle: false.
