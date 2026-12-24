const PasskeyDetails = ({ passkey }) => {
    return (
        <div className="portal-passkey-details">
            <div>
                <span className="portal-field-label">Date registered</span>
                <div>{passkey.created || 'N/A'}</div>
            </div>
            <div>
                <span className="portal-field-label">AAGUID</span>
                <div className="portal-method-meta">{passkey.aaGuid || 'N/A'}</div>
            </div>
        </div>
    );
};

export default PasskeyDetails;
