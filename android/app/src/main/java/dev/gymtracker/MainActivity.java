package dev.gymtracker;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SafFolderPlugin.class); // our own plugin; npm plugins are registered automatically
        super.onCreate(savedInstanceState);
    }
}
