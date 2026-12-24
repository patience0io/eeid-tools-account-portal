import { FaPlus } from 'react-icons/fa';

const PasskeysHeader = ({ count, maxCount, onAddClick, isLoading = false }) => {
    return (
        <button
            type="button"
            className="portal-button"
            onClick={onAddClick}
            disabled={count >= maxCount || isLoading}
            title={count >= maxCount ? `You can register up to ${maxCount} passkeys.` : undefined}
        >
            <FaPlus className="me-1" />
            Add passkey
        </button>
    );
};

export default PasskeysHeader;
