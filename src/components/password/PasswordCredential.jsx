import { FaLock } from 'react-icons/fa';
import { formatDetailedDate } from '../../utils/graphServiceUtils';

const PasswordCredential = ({ password, onChange, disabled = false }) => (
    <div className="portal-method-row">
        <div className="portal-method-main">
            <FaLock className="portal-method-icon" aria-hidden="true" />
            <div>
                <strong>Password</strong>
                <div className="portal-method-meta">
                    {password.lastUpdatedDateTime
                        ? `Last updated ${formatDetailedDate(password.lastUpdatedDateTime)}`
                        : 'Password sign-in is enabled for this account.'}
                </div>
            </div>
        </div>
        <button
            type="button"
            className="portal-button secondary"
            onClick={onChange}
            disabled={disabled || !password.updateHref}
            aria-label="Change password"
            title={!password.updateHref ? 'Password changes are not available for this account.' : undefined}
        >
            Change
        </button>
    </div>
);

export default PasswordCredential;
