# Branding

The portal takes the same files as Microsoft Entra's modern company branding, so customers see one look when they sign in and when they manage their account. You don't edit any CSS.

## Add your brand

1. Get your files, from either place:
   - **EEID Tools:** choose **Save template files**, then copy everything in the `EEID-…` folder into this repo's [`branding`](../branding) folder.
   - **Entra admin center:** in your branding theme, set **Styling method** to **Advanced** and download the JSON. Save it as `branding/styling.json`. Add the logos and backgrounds you uploaded, using the file names below.
2. Run `npm start` to look at it. The page reloads when you change a file.
3. Build and deploy as usual. The build prints a warning if text would be hard to read.

If you use the identity API, run `npm run emails` to give its [customer emails](EMAILS.md) the same color and logo.

Without any files, the portal uses Microsoft's default Fluent look, the same blue as an unbranded sign-in page.

| Branded, dark mode | No branding files, on a phone |
| --- | --- |
| ![Security info page in dark mode with a company's colors and logo](images/security-info-branded-dark.webp) | <img src="images/phone.webp" alt="Security info page on a phone in the default blue" width="240"> |

The styling file is part of an Entra preview, so Microsoft may still change it.

## Files

| File | Used for |
|---|---|
| `styling.json` | Colors, font, text sizes and corners, for light and dark mode |
| `banner-logo-light`, `banner-logo-dark` | Logo in the header and on the signed-out page. The organization name is written beside it unless the logo is wide. |
| `square-logo` | Browser tab and home screen icon |
| `background-light`, `background-dark` | Background of the signed-out page |
| `brand.txt` | Organization name, welcome text, and Help, Privacy and Terms links |

Images can be `.png`, `.jpg`, `.svg` or `.webp`. If there is only a light or a dark version, it is used for both.

`sign-in-page.html` is ignored, because it only works on Microsoft's sign-in page.

EEID Tools writes `brand.txt` for you. To write it yourself:

```text
organization: Contoso Outdoors
headline: Welcome to your account
message: Sign in to continue with {organization}.
help_page: https://contoso.example/help
privacy_page: https://contoso.example/privacy
terms_page: https://contoso.example/terms
```

`brandName` and `tagline` in [`portalConfig.js`](../src/config/portalConfig.js) replace the name and welcome text when you set them.

## What carries over from styling.json

| In `styling.json` | In the portal |
|---|---|
| `themeColorRamp` | Buttons, links, icons and highlights |
| `colorStyles`, `typographyStyles`, `borderStyles`, `spacingStyles` and other Fluent token groups | The Fluent token with the same name |
| `signInContainerStyles` background and corners | Signed-out box. The corners also apply to every card and dialog. |
| `backgroundStyles.fillColor` | Signed-out page, behind the background image |
| `titleStyles.color` | Signed-out title |
| `headerStyles`, `footerStyles` colors | Header and footer |
| `primaryButtonStyles`, `secondaryButtonStyles` colors and corners | Buttons |
| `inputStyles` corners | Text boxes |
| `tileStyles.secondaryTextColor` | Secondary text |
| `fontFaceStyles` | Brand font |

Sizes, alignment and spacing of the sign-in form are ignored. They describe a page the portal doesn't have.

You can leave out anything you don't want to change. A file with only the 16 colors of a Fluent brand ramp also works, such as `BrandVariants` from a Fluent UI app saved as JSON.

## Light and dark mode

The portal follows the customer's device. To use one mode for everyone, set `themeMode` to `'light'` or `'dark'` in `portalConfig.js`. Do this if you chose **Light only** or **Dark only** in Entra, because that choice isn't saved in the files.

The always-dark style in EEID Tools needs no setting.

The portal differs from Entra in two ways:

- If only one mode has a `themeColorRamp`, the other mode uses it too. Entra would go back to blue.
- If links would be hard to read, the portal uses the next readable color in your ramp. Entra's own template needs this in dark mode.

## Brand fonts

If `styling.json` has `fontFaceStyles`, customers' browsers load the font from the address in it. The build adds only that host to the site's security policy. The font host must allow requests from your portal's address (CORS). Otherwise the next font in `fontFamilyBase` is used.

## If something looks wrong

| Problem | Fix |
|---|---|
| Buttons stay blue after changing the ramp | Entra's template sets `primaryButtonStyles.backgroundColor`. Remove that line. |
| The build says a value "is not a plain CSS value" | Use a color, size, number or font list. Links to files and `var()` are not allowed. |
| The name appears twice | Your logo contains the name but is nearly square. Use a wider version. |
| The logo is hard to see in dark mode | Add `banner-logo-dark`. |

## How it works

[`scripts/branding.js`](../scripts/branding.js) reads the folder at build time and passes your colors through Microsoft's [`@fluentui/tokens`](https://www.npmjs.com/package/@fluentui/tokens) package. The result is plain CSS variables with Fluent's names, such as `--colorBrandBackground`. The portal's own styles and its Bootstrap dialogs use only those variables.

The package is used only while building, so customers download no extra script. It is still a pre-release version, so the exact version is pinned.
