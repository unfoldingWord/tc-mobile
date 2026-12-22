package org.unfoldingword.tcmobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // A local plugin is registered before super.onCreate, which builds the bridge.
        registerPlugin(WindowBackgroundPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
