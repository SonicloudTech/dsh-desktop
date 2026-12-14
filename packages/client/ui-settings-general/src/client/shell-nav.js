/** Cross-surface settings navigation: lets entries outside the settings tree
 * (the voice-mouse composer chip) open the dialog straight at their section
 * without reaching into the shell store. */
import { Service } from '@deepseek-ai/cordis';
/** Opens the settings dialog with one section active, on the shell's shared store. */
export class SettingsShellNav extends Service {
    openSectionImpl;
    /**
     * @param ctx - client root Context owning the settings shell plugin.
     */
    constructor(ctx) {
        super(ctx, 'settingsShellNav');
    }
    /**
     * Wire the shell's store action; called once by the shell that owns the store.
     * @param openSection - the shell store's `openSection` dispatch.
     */
    attach(openSection) {
        this.openSectionImpl = openSection;
    }
    /**
     * Open the settings dialog with one section active.
     * @param id - section key as registered on the `settings.section` slot.
     */
    openSection(id) {
        const openSection = this.openSectionImpl;
        if (openSection === undefined)
            throw new Error('settings shell nav: the shell has not attached its store');
        openSection(id);
    }
}
//# sourceMappingURL=shell-nav.js.map