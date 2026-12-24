# Customer emails

The [identity API](IDENTITY-CHANGES.md) emails customers a code when they change their sign-in email, and tells them about changes to their account. The emails follow Microsoft's Fluent design and have a light and a dark look. You don't have to change anything to use them.

![The email with a verification code, in light and dark mode](images/emails.webp)

## Choose a template

| Template | Look |
|---|---|
| `elegant` (default) | A card with a colored edge, and the code in a tinted box |
| `simple` | Text on a plain background |

To use `simple`, add this to the `identityApi` value in your Bicep parameters and deploy:

```json
"emailTemplate": "simple"
```

You can also change the function app's `EMAIL_TEMPLATE` setting, but the next Bicep deployment sets it back to the value in your parameters.

## Use your colors and logo

1. Add your files to the [`branding`](../branding) folder. See [Branding](BRANDING.md).
2. In the root of this repository, run `npm ci` if you haven't yet, then:

   ```powershell
   npm run emails
   ```

3. Open `email-previews/index.html` to see every email in both templates. Switch your device between light and dark mode to see both looks.
4. [Publish the API](IDENTITY-CHANGES.md#6-publish-the-api).

The color comes from the portal's main button. Lighter and darker shades are worked out from it, so text stays readable. The logo comes from `banner-logo-light.png`. It must be a `.png` file under 100 KB, because many mail apps can't show `.svg`. The logo always sits on white, so it's readable in dark mode too.

The command saves these to `identity-api/templates/brand.json`, which Git ignores. If you publish the API from another computer or a pipeline, run the command there first.

## Make your own template

1. Copy `identity-api/templates/elegant.html` to a new file in the same folder, such as `contoso.html`.
2. Edit the copy, and run `npm run emails` to see it.
3. Set `emailTemplate` to `contoso`, deploy, and publish the API.

A file has two parts: the page, and the blocks below it that messages are built from. Keep the `<!-- block: … -->` and `<!-- end -->` lines.

| Block | Values you can use | Used for |
|---|---|---|
| Page | `subject`, `preview`, `title`, `portalName`, `brand`, `content`, `support` | Everything around the message |
| `logo` | `src`, `width`, `height`, `portalName` | Your logo, inside `brand` |
| `name` | `portalName` | The portal name, inside `brand`. Left out when the logo is wide enough to contain it. |
| `text` | `text` | A paragraph |
| `code` | `code`, `note` | The verification code |
| `details`, `row` | `rows`; `label`, `value` | The table in a password request |
| `notice` | `heading`, `text` | Advice, such as what to do if it wasn't them |
| `link` | `href`, `label` | Your support page or address |

Write a value as `{{title}}`. Every block can also use these colors: `accent`, `accentLight`, `link`, `tint`, `tintBorder`, `darkLink`, `darkTint` and `darkTintBorder`.

If a block or an important value is missing, `npm run emails` says which one. The API checks too, and doesn't start with a broken template.

The wording is in [`identity-api/src/email.js`](../identity-api/src/email.js), so both templates always say the same thing.

### Keep it readable in every mail app

- **Use tables and `style=""`.** Outlook for Windows ignores much of modern CSS.
- **Put light colors in `style=""`** and dark ones in the `prefers-color-scheme` block. Some apps ignore that block and recolor the email themselves.
- **Don't put white text on a brand color.** Gmail can recolor one and not the other.
- **Don't link to images or fonts on the web.** Many apps block them, and they tell the server when a customer opens the email.
- **Keep the code as text,** so customers can copy it and screen readers can read it.

Browser previews can't show how each mail app changes an email. Before you go live, send yourself one and open it in the apps your customers use, in light and dark mode.
