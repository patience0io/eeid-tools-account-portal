import { useState } from 'react';
import { FaChevronDown, FaChevronRight, FaKey } from 'react-icons/fa';
import { HiOutlineTrash } from 'react-icons/hi';
import PasskeyDetails from './PasskeyDetails';
import { parseDeviceModel } from './utils';

const PasskeyItem = ({ passkey, onDelete, isLoading = false, deleteGuard }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const deviceDetails = parseDeviceModel(passkey.model);
    const deleteBlocked = deleteGuard?.allowed === false;

    return (
        <div className="portal-method-row portal-passkey-row">
            <div className="portal-passkey-main">
                <div className="portal-method-main">
                    <FaKey className="portal-method-icon" aria-hidden="true" />
                    <div>
                        <strong>{passkey.name || 'Passkey'}</strong>
                        <div className="portal-method-meta">
                            {passkey.passkeyType || 'Passkey'}
                            {deviceDetails.authenticatorDevice ? ` · ${deviceDetails.authenticatorDevice}` : ''}
                            {deviceDetails.method ? ` · ${deviceDetails.method}` : ''}
                        </div>
                        {deleteBlocked ? (
                            <div className="portal-guard-note">{deleteGuard.reason}</div>
                        ) : null}
                    </div>
                </div>
                <div className="portal-method-actions">
                    <button
                        type="button"
                        className="portal-icon-button"
                        onClick={() => onDelete(passkey)}
                        disabled={isLoading || !passkey.canDelete || deleteBlocked}
                        title={deleteBlocked ? deleteGuard.reason : 'Delete passkey'}
                        aria-label={deleteBlocked ? deleteGuard.reason : 'Delete passkey'}
                    >
                        <HiOutlineTrash />
                    </button>
                    <button
                        type="button"
                        className="portal-icon-button quiet"
                        onClick={() => setIsExpanded((current) => !current)}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? 'Hide passkey details' : 'Show passkey details'}
                    >
                        {isExpanded ? <FaChevronDown size={12} /> : <FaChevronRight size={12} />}
                    </button>
                </div>
            </div>
            {isExpanded ? <PasskeyDetails passkey={passkey} /> : null}
        </div>
    );
};

export default PasskeyItem;
