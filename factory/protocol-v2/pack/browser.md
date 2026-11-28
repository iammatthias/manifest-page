## clientDataJSON from Chromium (virtual authenticator, 60 assertions)

HeadlessChrome/153.0.8010.12

- 49 of 60: `{"type":"webauthn.get","challenge":"…","origin":"http://localhost:59765","crossOrigin":false} | authenticatorData 37 B, flags 0x5`
- 11 of 60: `{"type":"webauthn.get","challenge":"…","origin":"http://localhost:59765","crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"} | authenticatorData 37 B, flags 0x5`

## Unpack and verify time, median of 9 interleaved runs (range), ms

### Chromium (HeadlessChrome/153.0.8010.12)

| link | pack B | gzip B | decode today | unpack | whole inspectLink, pack |
| --- | --- | --- | --- | --- | --- |
| 10 editions, edition link | 1,790 | 2,820 | 0.2 (0.1-0.3) | 0.4 (0.3-0.6) | 0.9 (0.8-1.1) |
| 10 editions, edition link, index of 10 | 2,282 | 3,431 | 0.3 (0.2-0.5) | 0.5 (0.5-0.8) | 1.1 (1.0-1.4) |
| 200 editions, edition link | 1,805 | 2,844 | 0.2 (0.2-0.4) | 0.5 (0.3-0.6) | 0.9 (0.7-1.0) |
| 200 editions, edition link, index of 200 | 12,649 | 14,760 | 1.6 (1.3-2.1) | 5.5 (4.6-6.0) | 8.1 (7.6-8.9) |
| 200 editions, edition link, index + 3 | 15,024 | 17,261 | 1.5 (1.4-3.0) | 4.8 (4.6-7.1) | 7.6 (7.4-8.7) |
| 2,000 editions, edition link | 2,100 | 3,163 | 0.2 (0.1-0.3) | 0.3 (0.3-0.4) | 0.7 (0.6-0.8) |
| 2,000 editions, edition link, index of 416 | 21,946 | 26,806 | 2.6 (2.5-6.1) | 9.7 (9.1-17.8) | 14.3 (13.7-17.6) |

### Bun 1.4.4

| link | pack B | gzip B | decode today | unpack | whole inspectLink, pack |
| --- | --- | --- | --- | --- | --- |
| 10 editions, edition link | 1,790 | 2,820 | 0.2 (0.2-0.3) | 0.5 (0.5-0.8) | 1.2 (1.1-1.6) |
| 10 editions, edition link, index of 10 | 2,282 | 3,431 | 0.3 (0.2-0.3) | 0.9 (0.8-1.1) | 1.8 (1.7-2.0) |
| 200 editions, edition link | 1,805 | 2,844 | 0.2 (0.2-0.2) | 0.5 (0.5-0.6) | 1.1 (1.0-1.2) |
| 200 editions, edition link, index of 200 | 12,649 | 14,760 | 1.5 (1.3-1.6) | 10.8 (9.5-12.9) | 17.8 (13.7-20.9) |
| 200 editions, edition link, index + 3 | 15,024 | 17,261 | 1.5 (1.5-1.6) | 10.0 (8.9-11.8) | 16.8 (15.4-19.2) |
| 2,000 editions, edition link | 2,100 | 3,163 | 0.2 (0.2-0.2) | 0.6 (0.5-0.6) | 1.1 (1.1-1.2) |
| 2,000 editions, edition link, index of 416 | 21,946 | 26,806 | 2.5 (2.3-2.9) | 18.8 (18.4-20.3) | 30.9 (29.3-32.5) |
