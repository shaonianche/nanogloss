# Third-party notices

NanoGloss bundles third-party software in the built extension. The full notices, including the
license texts and copyright notices, are in
[public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt). That file is also included in
the packaged extension as `THIRD_PARTY_NOTICES.txt`.

The production dependency tree currently contains:

| License | Packages |
| --- | ---: |
| Apache-2.0 | 10 |
| MIT | 12 |
| 0BSD | 1 |

The Apache-2.0 packages are:

```text
@heroui/react 3.2.9
@heroui/styles 3.2.9
@internationalized/date 3.12.4
@internationalized/number 3.6.10
@internationalized/string 3.2.10
@react-types/shared 3.37.1
@swc/helpers 0.5.23
react-aria 3.54.0
react-aria-components 1.23.0
react-stately 3.52.0
```

NanoGloss itself is MIT-licensed; see [LICENSE](LICENSE). Regenerate the list when a production
dependency changes.
