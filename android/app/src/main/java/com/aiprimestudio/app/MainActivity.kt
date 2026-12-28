package com.aiprimestudio.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.lifecycleScope
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.*
import com.aiprimestudio.app.auth.AuthManager
import com.aiprimestudio.app.billing.BillingManager
import com.aiprimestudio.app.data.repository.AppRepository
import com.aiprimestudio.app.data.security.AppCheckManager
import com.aiprimestudio.app.ui.navigation.Screen
import com.aiprimestudio.app.ui.screens.*
import com.aiprimestudio.app.ui.theme.AIPrimeStudioTheme
import com.aiprimestudio.app.ui.theme.AmberGold
import com.aiprimestudio.app.ui.theme.CardSurface
import com.aiprimestudio.app.ui.theme.TextMuted

import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private lateinit var repository: AppRepository
    private lateinit var billingManager: BillingManager
    private lateinit var authManager: AuthManager

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Ensure Firebase App Check (Play Integrity) is initialized before Firebase Auth or API calls
        AppCheckManager.initialize(applicationContext)

        repository = AppRepository(applicationContext)
        billingManager = BillingManager(this, repository, lifecycleScope)
        authManager = AuthManager(this, repository)

        // Seamless startup session restoration on app relaunch
        lifecycleScope.launch {
            authManager.restoreSession()
        }

        setContent {
            AIPrimeStudioTheme {
                MainAppNavHost(
                    repository = repository,
                    billingManager = billingManager,
                    authManager = authManager
                )
            }
        }
    }
}

@Composable
fun MainAppNavHost(
    repository: AppRepository,
    billingManager: BillingManager,
    authManager: AuthManager
) {
    val navController = rememberNavController()
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route
    val currentUser by repository.currentUser.collectAsState()
    val authToken by repository.token.collectAsState()
    val isBillingReady by billingManager.isReady.collectAsState()

    val lifecycleOwner = LocalLifecycleOwner.current

    // Reconcile unconsumed/unverified Play purchases automatically after startup session restore or fresh sign-in
    LaunchedEffect(currentUser?.id, authToken, isBillingReady) {
        if (currentUser != null && !authToken.isNullOrBlank() && isBillingReady) {
            billingManager.restorePurchases(userTriggered = false)
        }
    }

    // Re-query Google Play purchases whenever the app returns to foreground (deduplicated inside BillingManager)
    DisposableEffect(lifecycleOwner, currentUser?.id, authToken, isBillingReady) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME &&
                currentUser != null &&
                !authToken.isNullOrBlank() &&
                isBillingReady
            ) {
                billingManager.refreshOnResume()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    val screens = listOf(
        Screen.Home,
        Screen.Studio,
        Screen.Avatar,
        Screen.Subscription,
        Screen.Profile
    )

    Scaffold(
        bottomBar = {
            NavigationBar(
                containerColor = CardSurface
            ) {
                screens.forEach { screen ->
                    val selected = currentRoute == screen.route ||
                        (screen == Screen.Studio && currentRoute?.startsWith(Screen.Studio.route) == true)
                    NavigationBarItem(
                        icon = { Icon(screen.icon, contentDescription = screen.title) },
                        label = {
                            Text(
                                text = screen.title,
                                maxLines = 1,
                                softWrap = false,
                                overflow = TextOverflow.Ellipsis,
                                fontSize = 11.sp
                            )
                        },
                        selected = selected,
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = AmberGold,
                            selectedTextColor = AmberGold,
                            indicatorColor = AmberGold.copy(alpha = 0.15f),
                            unselectedIconColor = TextMuted,
                            unselectedTextColor = TextMuted
                        ),
                        onClick = {
                            if (currentRoute != screen.route) {
                                navController.navigate(screen.route) {
                                    popUpTo(navController.graph.findStartDestination().id) {
                                        saveState = true
                                    }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            }
                        }
                    )
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = Screen.Home.route,
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            composable(Screen.Home.route) {
                HomeScreen(
                    repository = repository,
                    onNavigateToStudio = { templateId ->
                        navController.navigate("${Screen.Studio.route}?templateId=$templateId")
                    },
                    onNavigateToSubscription = {
                        navController.navigate(Screen.Subscription.route)
                    },
                    onNavigateToAvatar = {
                        navController.navigate(Screen.Avatar.route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }

            composable("${Screen.Studio.route}?templateId={templateId}") { backStackEntry ->
                val templateId = backStackEntry.arguments?.getString("templateId")
                StudioScreen(
                    repository = repository,
                    selectedTemplateId = templateId,
                    onNavigateToSubscription = {
                        navController.navigate(Screen.Subscription.route)
                    },
                    onNavigateToAvatar = {
                        navController.navigate(Screen.Avatar.route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }

            composable(Screen.Studio.route) {
                StudioScreen(
                    repository = repository,
                    selectedTemplateId = null,
                    onNavigateToSubscription = {
                        navController.navigate(Screen.Subscription.route)
                    },
                    onNavigateToAvatar = {
                        navController.navigate(Screen.Avatar.route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }

            composable(Screen.Avatar.route) {
                AvatarScreen(
                    repository = repository,
                    onNavigateToSubscription = {
                        navController.navigate(Screen.Subscription.route)
                    },
                    onNavigateToProfile = {
                        navController.navigate(Screen.Profile.route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }

            composable(Screen.Subscription.route) {
                SubscriptionScreen(
                    repository = repository,
                    billingManager = billingManager,
                    onNavigateToProfile = {
                        navController.navigate(Screen.Profile.route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }

            composable(Screen.Profile.route) {
                ProfileScreen(
                    repository = repository,
                    authManager = authManager,
                    onNavigateToSubscription = {
                        navController.navigate(Screen.Subscription.route)
                    }
                )
            }
        }
    }
}
