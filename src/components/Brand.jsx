import { footer, images, logoHasName, portalMark, portalName } from '../config/branding';

/** Swaps light and dark artwork without script, so the right one loads first time. */
const ThemedImage = ({ light, dark, ...props }) => (
    <picture>
        {light && dark ? <source media="(prefers-color-scheme: dark)" srcSet={dark} /> : null}
        <img src={light || dark} {...props} />
    </picture>
);

/** The logo, or a letter mark without one. The name is added unless the logo already shows it. */
export const BrandLogo = ({ showName = true, large = false }) => {
    const hasLogo = Boolean(images.logoLight || images.logoDark);
    const nameInLogo = hasLogo && logoHasName;
    return (
        <>
            {hasLogo ? (
                <ThemedImage
                    light={images.logoLight}
                    dark={images.logoDark}
                    alt={nameInLogo && showName ? portalName : ''}
                    className={large ? 'portal-brand-logo large' : 'portal-brand-logo'}
                />
            ) : (
                <span className={large ? 'portal-brand-mark large' : 'portal-brand-mark'} aria-hidden="true">{portalMark}</span>
            )}
            {showName && !nameInLogo ? <span className="portal-brand-name">{portalName}</span> : null}
        </>
    );
};

export const BrandBackground = () => (images.backgroundLight || images.backgroundDark ? (
    <div className="portal-art" aria-hidden="true">
        <ThemedImage light={images.backgroundLight} dark={images.backgroundDark} alt="" />
    </div>
) : null);

export const BrandFooter = () => (footer.links.length ? (
    <footer className="portal-footer">
        <span>{footer.organization}</span>
        {footer.links.map(([label, url]) => (
            <a key={label} href={url} target="_blank" rel="noreferrer">{label}<span className="visually-hidden"> (opens in a new tab)</span></a>
        ))}
    </footer>
) : null);
