import PasskeyItem from '../../passkeys/components/PasskeyItem';
import PasswordCredential from '../../password/PasswordCredential';

const CredentialsList = ({ password, passkeys, onChangePassword, onDelete, deleteGuardFor }) => {
    return (
        <div className="portal-method-list">
            {password && <PasswordCredential password={password} onChange={onChangePassword} />}
            {passkeys.map((passkey) => (
                <PasskeyItem
                    key={passkey.id}
                    passkey={passkey}
                    onDelete={onDelete}
                    deleteGuard={deleteGuardFor?.(passkey)}
                />
            ))}
        </div>
    );
};

export default CredentialsList;
